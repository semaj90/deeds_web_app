//! Dense u64 membership bitsets and packed 13D candidate feature batches.
//! Every bitset is bound to an immutable corpus_revision and ordinal_dictionary_revision.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RevisionBoundBitset {
    pub corpus_revision: String,
    pub ordinal_dictionary_revision: String,
    pub universe_size: usize,
    pub words: Vec<u64>,
}

impl RevisionBoundBitset {
    pub fn new(
        corpus_revision: impl Into<String>,
        ordinal_dictionary_revision: impl Into<String>,
        universe_size: usize,
    ) -> Self {
        let word_count = (universe_size + 63) / 64;
        Self {
            corpus_revision: corpus_revision.into(),
            ordinal_dictionary_revision: ordinal_dictionary_revision.into(),
            universe_size,
            words: vec![0u64; word_count],
        }
    }

    pub fn set(&mut self, ordinal: usize) -> Result<(), &'static str> {
        if ordinal >= self.universe_size {
            return Err("BITSET_ORDINAL_OUT_OF_RANGE");
        }
        self.words[ordinal >> 6] |= 1u64 << (ordinal & 63);
        Ok(())
    }

    pub fn from_le_bytes(
        corpus_revision: impl Into<String>,
        ordinal_dictionary_revision: impl Into<String>,
        universe_size: usize,
        bytes_le: &[u8],
    ) -> Result<Self, &'static str> {
        let word_count = (universe_size + 63) / 64;
        if bytes_le.len() != word_count * 8 {
            return Err("BITSET_BYTE_LENGTH_MISMATCH");
        }
        let mut words = Vec::with_capacity(word_count);
        for chunk in bytes_le.chunks_exact(8) {
            words.push(u64::from_le_bytes([
                chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
            ]));
        }
        let rem_bits = universe_size & 63;
        if rem_bits != 0 && !words.is_empty() {
            let valid_mask = (1u64 << rem_bits) - 1;
            if (words[word_count - 1] & !valid_mask) != 0 {
                return Err("BITSET_NONZERO_UNUSED_TAIL_BITS");
            }
        }
        Ok(Self {
            corpus_revision: corpus_revision.into(),
            ordinal_dictionary_revision: ordinal_dictionary_revision.into(),
            universe_size,
            words,
        })
    }

    pub fn to_le_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.words.len() * 8);
        for w in &self.words {
            out.extend_from_slice(&w.to_le_bytes());
        }
        out
    }

    fn check_compatible(&self, other: &Self) -> Result<(), &'static str> {
        if self.corpus_revision != other.corpus_revision {
            return Err("BITSET_CORPUS_REVISION_MISMATCH");
        }
        if self.ordinal_dictionary_revision != other.ordinal_dictionary_revision {
            return Err("BITSET_ORDINAL_DICT_REVISION_MISMATCH");
        }
        if self.universe_size != other.universe_size || self.words.len() != other.words.len() {
            return Err("BITSET_UNIVERSE_SIZE_MISMATCH");
        }
        Ok(())
    }

    pub fn bit_and(&self, other: &Self) -> Result<Self, &'static str> {
        self.check_compatible(other)?;
        let words = self
            .words
            .iter()
            .zip(&other.words)
            .map(|(a, b)| a & b)
            .collect();
        Ok(Self {
            corpus_revision: self.corpus_revision.clone(),
            ordinal_dictionary_revision: self.ordinal_dictionary_revision.clone(),
            universe_size: self.universe_size,
            words,
        })
    }

    pub fn bit_or(&self, other: &Self) -> Result<Self, &'static str> {
        self.check_compatible(other)?;
        let words = self
            .words
            .iter()
            .zip(&other.words)
            .map(|(a, b)| a | b)
            .collect();
        Ok(Self {
            corpus_revision: self.corpus_revision.clone(),
            ordinal_dictionary_revision: self.ordinal_dictionary_revision.clone(),
            universe_size: self.universe_size,
            words,
        })
    }

    pub fn bit_xor(&self, other: &Self) -> Result<Self, &'static str> {
        self.check_compatible(other)?;
        let words = self
            .words
            .iter()
            .zip(&other.words)
            .map(|(a, b)| a ^ b)
            .collect();
        Ok(Self {
            corpus_revision: self.corpus_revision.clone(),
            ordinal_dictionary_revision: self.ordinal_dictionary_revision.clone(),
            universe_size: self.universe_size,
            words,
        })
    }

    pub fn popcount(&self) -> u64 {
        self.words.iter().map(|w| w.count_ones() as u64).sum()
    }

    pub fn active_ordinals(&self) -> Vec<u32> {
        let mut out = Vec::new();
        for (word_idx, &w) in self.words.iter().enumerate() {
            let mut rem = w;
            while rem != 0 {
                let tz = rem.trailing_zeros() as usize;
                let ord = (word_idx << 6) + tz;
                if ord < self.universe_size {
                    out.push(ord as u32);
                }
                rem &= rem - 1;
            }
        }
        out
    }
}

pub const RERANKER_FEATURE_DIM: usize = 13;
pub const VALIDITY_MASK_13D_RESERVED_BITS: u16 = 0xE000;

pub fn validate_13d_validity_mask_u16(mask: u16) -> Result<(), &'static str> {
    if (mask & VALIDITY_MASK_13D_RESERVED_BITS) != 0 {
        return Err("INVALID_13D_MASK_RESERVED_BITS");
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq)]
pub struct Packed13DFeatureBatch {
    pub corpus_revision: String,
    pub ordinals_u32: Vec<u32>,
    pub features_f32: Vec<f32>,
    pub validity_masks_u16: Vec<u16>,
}

impl Packed13DFeatureBatch {
    /// Pack N candidate 13D feature vectors (`Option<f32>` per slot) into a contiguous
    /// row-major FP32 matrix (`N * 13`) plus `u16` validity bitmasks so unavailable
    /// features (bit=0) are never confused with legitimate zero-valued features (bit=1).
    pub fn pack(
        corpus_revision: impl Into<String>,
        rows: &[(u32, [Option<f32>; RERANKER_FEATURE_DIM])],
    ) -> Result<Self, &'static str> {
        let mut ordinals_u32 = Vec::with_capacity(rows.len());
        let mut features_f32 = Vec::with_capacity(rows.len() * RERANKER_FEATURE_DIM);
        let mut validity_masks_u16 = Vec::with_capacity(rows.len());

        for (ord, feats) in rows {
            ordinals_u32.push(*ord);
            let mut mask: u16 = 0;
            for (idx, slot) in feats.iter().enumerate() {
                match slot {
                    Some(v) => {
                        if !v.is_finite() {
                            return Err("NONFINITE_FEATURE_VALUE");
                        }
                        mask |= 1u16 << idx;
                        features_f32.push(*v);
                    }
                    None => {
                        features_f32.push(0.0f32);
                    }
                }
            }
            validity_masks_u16.push(mask);
        }

        Ok(Self {
            corpus_revision: corpus_revision.into(),
            ordinals_u32,
            features_f32,
            validity_masks_u16,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_bitset_and_or_xor_popcount_and_revision_guard() {
        let mut a = RevisionBoundBitset::new("sha256:c1", "sha256:d1", 130);
        let mut b = RevisionBoundBitset::new("sha256:c1", "sha256:d1", 130);
        a.set(0).unwrap();
        a.set(5).unwrap();
        a.set(129).unwrap();
        b.set(5).unwrap();
        b.set(70).unwrap();
        b.set(129).unwrap();

        let inter = a.bit_and(&b).unwrap();
        assert_eq!(inter.popcount(), 2);
        assert_eq!(inter.active_ordinals(), vec![5, 129]);

        let uni = a.bit_or(&b).unwrap();
        assert_eq!(uni.popcount(), 4);
        assert_eq!(uni.active_ordinals(), vec![0, 5, 70, 129]);

        let ex = a.bit_xor(&b).unwrap();
        assert_eq!(ex.popcount(), 2);
        assert_eq!(ex.active_ordinals(), vec![0, 70]);

        let wrong_rev = RevisionBoundBitset::new("sha256:c2", "sha256:d1", 130);
        assert_eq!(a.bit_and(&wrong_rev).unwrap_err(), "BITSET_CORPUS_REVISION_MISMATCH");
    }

    #[test]
    fn test_bitset_boundary_bits_and_unused_tail_rejection() {
        let mut bs = RevisionBoundBitset::new("sha256:c1", "sha256:d1", 130);
        for ord in [0usize, 63, 64, 127] {
            bs.set(ord).unwrap();
        }
        let bytes = bs.to_le_bytes();
        assert_eq!(bytes.len(), 24);
        assert_eq!(bytes[0] & 1, 1); // bit 0
        assert_eq!(bytes[7] & 0x80, 0x80); // bit 63
        assert_eq!(bytes[8] & 1, 1); // bit 64
        assert_eq!(bytes[15] & 0x80, 0x80); // bit 127

        let roundtrip = RevisionBoundBitset::from_le_bytes("sha256:c1", "sha256:d1", 130, &bytes).unwrap();
        assert_eq!(roundtrip.active_ordinals(), vec![0, 63, 64, 127]);

        let mut bad_bytes = bytes.clone();
        bad_bytes[16] = 0b100; // bit 130 (unused tail bit for universe_size=130)
        assert_eq!(
            RevisionBoundBitset::from_le_bytes("sha256:c1", "sha256:d1", 130, &bad_bytes).unwrap_err(),
            "BITSET_NONZERO_UNUSED_TAIL_BITS"
        );
    }

    #[test]
    fn test_packed_13d_feature_batch_preserves_missing_vs_zero() {
        let mut row0 = [None; RERANKER_FEATURE_DIM];
        row0[0] = Some(0.0); // present zero!
        row0[1] = Some(0.85);
        row0[12] = Some(0.42);

        let batch = Packed13DFeatureBatch::pack("sha256:c1", &[(42, row0)]).unwrap();
        assert_eq!(batch.ordinals_u32, vec![42]);
        assert_eq!(batch.features_f32.len(), 13);
        assert_eq!(batch.validity_masks_u16[0], (1 << 0) | (1 << 1) | (1 << 12));
        assert_eq!(batch.features_f32[0], 0.0);
        assert_eq!(batch.features_f32[2], 0.0); // missing slot

        let mut bad = [None; RERANKER_FEATURE_DIM];
        bad[0] = Some(f32::NAN);
        assert_eq!(Packed13DFeatureBatch::pack("sha256:c1", &[(1, bad)]).unwrap_err(), "NONFINITE_FEATURE_VALUE");

        assert!(validate_13d_validity_mask_u16(batch.validity_masks_u16[0]).is_ok());
        assert_eq!(validate_13d_validity_mask_u16(1u16 << 13).unwrap_err(), "INVALID_13D_MASK_RESERVED_BITS");
        assert_eq!(validate_13d_validity_mask_u16(0x8000).unwrap_err(), "INVALID_13D_MASK_RESERVED_BITS");
    }

    #[test]
    fn test_bitset_all_portability_boundaries_and_pg_bytea_lsb0() {
        let mut bs = RevisionBoundBitset::new("sha256:c1", "sha256:d1", 130);
        let boundaries = [0usize, 1, 7, 8, 31, 32, 63, 64, 65, 127, 128];
        for &ord in &boundaries {
            bs.set(ord).unwrap();
        }
        let bytes = bs.to_le_bytes();
        // PG18 decode('01', 'hex') LSB0 parity: ordinal 0 sets bit 0 (0x01) of byte 0
        assert_eq!(bytes[0] & 0x01, 0x01);
        let roundtrip = RevisionBoundBitset::from_le_bytes("sha256:c1", "sha256:d1", 130, &bytes).unwrap();
        assert_eq!(roundtrip.active_ordinals(), boundaries.iter().map(|&x| x as u32).collect::<Vec<_>>());
    }
}
