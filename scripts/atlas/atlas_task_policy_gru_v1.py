"""Offline GRU challenger scaffold. No CLI training or self-issued authority.
Host must supply a trusted admission callback from existing Atlas governance.
This module is NOT an implementation of the canonical eligibility gate.
"""
from __future__ import annotations
import hashlib
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import torch
from torch import nn
from safetensors.torch import save_file, load_file


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@dataclass(frozen=True)
class Admission:
    dataset_sha256: str
    dataset_revision: str
    feature_names: tuple[str, ...]
    feature_schema_revision: str
    eligibility_receipt_sha256: str
    authorization_receipt_sha256: str
    # A host adapter must check actual eligibility, source/label readback,
    # model-training permission, partition policy and GPU lifecycle authority.


@dataclass(frozen=True)
class Config:
    hidden_size: int = 64
    batch_size: int = 4
    epochs: int = 10
    learning_rate: float = 0.001
    seed: int = 42
    device: str = 'cpu'
    max_steps: int = 64


class AtlasTaskPolicyGRU(nn.Module):
    def __init__(self, feature_count: int, hidden_size: int = 64):
        super().__init__()
        self.encoder = nn.Linear(feature_count * 2, hidden_size)
        self.gru = nn.GRU(hidden_size, hidden_size, batch_first=True)
        self.success_head = nn.Linear(hidden_size, 1)

    def forward(self, x: torch.Tensor, lengths: torch.Tensor) -> torch.Tensor:
        states, _ = self.gru(torch.relu(self.encoder(x)))
        last = states[torch.arange(x.shape[0], device=x.device), lengths.to(x.device) - 1]
        return self.success_head(last).squeeze(-1)


class AtlasDeepEventGRUChallenger(nn.Module):
    """CPU-reference challenger. Head meanings must be supplied by a reviewed target schema.

    Input is [batch, time, 32 values + 32 presence bits]. Convolutions use
    left padding so a step cannot observe future events. This module grants
    no training or execution authority.
    """
    def __init__(self, head_names: tuple[str, ...], hidden_size: int = 64):
        super().__init__()
        if len(head_names) != 4 or len(set(head_names)) != 4 or any(not n or '.' in n for n in head_names):
            raise ValueError('FOUR_DISTINCT_HEAD_NAMES_REQUIRED')
        if hidden_size < 1:
            raise ValueError('INVALID_HIDDEN_SIZE')
        self.convs = nn.ModuleList(nn.Conv1d(64, hidden_size, k) for k in (3, 5))
        self.gru = nn.GRU(hidden_size * 2, hidden_size, num_layers=2, batch_first=True)
        self.heads = nn.ModuleDict({name: nn.Linear(hidden_size, 1) for name in head_names})

    def forward(self, x: torch.Tensor, lengths: torch.Tensor) -> dict[str, torch.Tensor]:
        if x.ndim != 3 or x.shape[2] != 64 or lengths.ndim != 1 or lengths.shape[0] != x.shape[0]:
            raise ValueError('EVENT_TENSOR_SHAPE_INVALID')
        if lengths.dtype != torch.int64 or x.shape[0] == 0 or torch.any(lengths < 1) or torch.any(lengths > x.shape[1]):
            raise ValueError('EVENT_LENGTH_INVALID')
        if not torch.isfinite(x).all():
            raise ValueError('EVENT_TENSOR_NONFINITE')
        channels = x.transpose(1, 2)
        local = torch.cat([torch.relu(conv(nn.functional.pad(channels, (k - 1, 0))))
                           for conv, k in zip(self.convs, (3, 5))], dim=1).transpose(1, 2)
        states, _ = self.gru(local)
        last = states[torch.arange(x.shape[0], device=x.device), lengths.to(x.device) - 1]
        return {name: head(last).squeeze(-1) for name, head in self.heads.items()}


def temporal_observations_to_tensor(compiled: dict, *, feature_names: tuple[str, ...],
                                    feature_revision: str) -> torch.Tensor:
    """Decode a host-verified temporal feature snapshot for inference only.

    The TypeScript compiler owns checksum verification. The caller must verify
    its receipt and supply the pinned schema identity before calling this.
    """
    if (compiled.get('schema') != 'atlas.temporal-event-features.v1'
            or compiled.get('featureRevision') != feature_revision
            or tuple(compiled.get('featureNames', ())) != feature_names
            or len(feature_names) != 32 or len(set(feature_names)) != 32):
        raise ValueError('TEMPORAL_FEATURE_SCHEMA_MISMATCH')
    rows = compiled.get('observations')
    if not isinstance(rows, list) or not rows:
        raise ValueError('TEMPORAL_OBSERVATIONS_REQUIRED')
    encoded, previous = [], 0
    for row in rows:
        sequence = row.get('ledgerSequence')
        values, mask = row.get('features'), row.get('presence')
        if (type(sequence) is not int or sequence <= previous or not isinstance(values, dict)
                or set(values) != set(feature_names) or not isinstance(mask, list) or len(mask) != 32):
            raise ValueError('TEMPORAL_OBSERVATION_INVALID')
        previous = sequence
        numeric = []
        for name, present in zip(feature_names, mask):
            value = values[name]
            if type(present) is not int or present not in (0, 1) or present != int(value is not None):
                raise ValueError('TEMPORAL_PRESENCE_MISMATCH')
            if value is not None and (type(value) not in (int, float) or not math.isfinite(value)):
                raise ValueError('TEMPORAL_FEATURE_NONFINITE')
            numeric.append(0.0 if value is None else float(value))
        encoded.append(numeric + [float(v) for v in mask])
    tensor = torch.tensor(encoded, dtype=torch.float32)
    if not torch.isfinite(tensor).all():
        raise ValueError('TEMPORAL_FEATURE_OVERFLOW')
    return tensor


def parse_episodes(raw: bytes, feature_names: tuple[str, ...], max_steps: int):
    """Strict scaffold transport, not the canonical eligibility schema.
    The host gate must independently validate all source and outcome receipts,
    prediction-time availability and family grouping before this parser runs.
    Missing features use a zero storage placeholder PLUS an explicit mask.
    """
    if not feature_names or len(set(feature_names)) != len(feature_names):
        raise ValueError('INVALID_FEATURE_SCHEMA')
    splits = {'TRAIN': [], 'HELD_OUT': []}
    families = {k: set() for k in splits}
    ids = set()
    for line in raw.decode('utf-8').splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        required = {'episode_id','source_family_id','split','observations','success_label'}
        if set(r) != required:
            raise ValueError('EPISODE_FIELDS_INVALID')
        eid, family, split = r['episode_id'], r['source_family_id'], r['split']
        if not isinstance(eid, str) or not eid or eid in ids or not isinstance(family, str) or not family:
            raise ValueError('EPISODE_IDENTITY_INVALID')
        if split not in splits or type(r['success_label']) is not int or r['success_label'] not in (0,1):
            raise ValueError('SPLIT_OR_LABEL_INVALID')
        obs = r['observations']
        if not isinstance(obs, list) or not 1 <= len(obs) <= max_steps:
            raise ValueError('SEQUENCE_LENGTH_INVALID')
        encoded = []
        for step in obs:
            if not isinstance(step, dict) or set(step) != set(feature_names):
                raise ValueError('FEATURE_SCHEMA_MISMATCH')
            vals, mask = [], []
            for name in feature_names:
                v = step[name]
                if v is not None and (type(v) not in (int,float) or not math.isfinite(v)):
                    raise ValueError('INVALID_FEATURE_VALUE')
                vals.append(0.0 if v is None else float(v))
                mask.append(float(v is not None))
            encoded.append(vals + mask)
        tensor = torch.tensor(encoded, dtype=torch.float32)
        if not torch.isfinite(tensor).all():
            raise ValueError('FEATURE_OVERFLOW')
        ids.add(eid); families[split].add(family)
        splits[split].append((tensor, float(r['success_label'])))
    if any(not v for v in splits.values()) or families['TRAIN'] & families['HELD_OUT']:
        raise ValueError('EMPTY_SPLIT_OR_SOURCE_FAMILY_LEAKAGE')
    if {y for _,y in splits['TRAIN']} != {0.,1.}:
        raise ValueError('TRAIN_REQUIRES_BOTH_OUTCOMES')
    return splits


def collate(batch):
    x, y = zip(*batch)
    return (nn.utils.rnn.pad_sequence(x, batch_first=True),
            torch.tensor([len(v) for v in x], dtype=torch.long),
            torch.tensor(y, dtype=torch.float32))


def export_weights(model: nn.Module, path: Path):
    """Export only tensor state; no pickle or optimizer object."""
    if path.suffix != '.safetensors' or path.exists():
        raise ValueError('CHECKPOINT_PATH_INVALID_OR_EXISTS')
    state = {k: v.detach().cpu().contiguous() for k,v in model.state_dict().items()}
    save_file(state, str(path), metadata={'format':'pt', 'architecture':'atlas-task-policy-gru-v1'})
    return sha256(path.read_bytes())


@torch.no_grad()
def evaluate(model, loader, device):
    model.eval(); logits=[]; labels=[]
    for x,l,y in loader:
        logits.append(model(x.to(device),l).cpu()); labels.append(y)
    z=torch.cat(logits); y=torch.cat(labels); p=z.sigmoid()
    return {'rows':len(y), 'log_loss':float(nn.functional.binary_cross_entropy_with_logits(z,y)),
            'brier_score':float(((p-y)**2).mean()),
            'accuracy_at_0_5':float(((p>=.5)==(y>=.5)).float().mean()),
            'positive_rate':float(y.mean())}


def train_offline(dataset_path: Path, output_dir: Path, config: Config, *,
                  admit: Callable[[bytes, Config], Admission]):
    """Host-only entry point. No default gate or command-line apply switch.
    Host admission callback must be wired to real existing repo gates. It must
    raise on missing authorization; a caller-created Admission is NOT proof.
    No database, HTTP, or model-promotion operation is performed here.
    """
    if not callable(admit):
        raise ValueError('TRUSTED_HOST_ADMISSION_REQUIRED')
    if config.device not in ('cpu','cuda') or not 1 <= config.batch_size <= 4 or not 1 <= config.epochs <= 100 or not 1 <= config.hidden_size <= 128 or not 1 <= config.max_steps <= 256 or not 0 < config.learning_rate <= .01:
        raise ValueError('CONFIG_OUT_OF_BOUNDS')
    raw=dataset_path.read_bytes(); digest=sha256(raw)
    approval=admit(raw,config)
    if not isinstance(approval,Admission) or approval.dataset_sha256 != digest:
        raise ValueError('ADMISSION_DATASET_MISMATCH')
    for value in (approval.eligibility_receipt_sha256,approval.authorization_receipt_sha256):
        if len(value)!=64 or any(c not in '0123456789abcdef' for c in value):
            raise ValueError('RECEIPT_DIGEST_INVALID')
    if not approval.dataset_revision or not approval.feature_schema_revision:
        raise ValueError('REVISION_REQUIRED')
    if output_dir.exists():
        raise ValueError('OUTPUT_EXISTS')
    splits=parse_episodes(raw,approval.feature_names,config.max_steps)
    if config.device=='cuda' and not torch.cuda.is_available():
        raise RuntimeError('CUDA_UNAVAILABLE_NO_FALLBACK')
    torch.manual_seed(config.seed)
    device=torch.device(config.device)
    if device.type=='cuda':
        torch.cuda.reset_peak_memory_stats()
    model=AtlasTaskPolicyGRU(len(approval.feature_names),config.hidden_size).to(device)
    train=torch.utils.data.DataLoader(splits['TRAIN'],batch_size=config.batch_size,shuffle=True,
        generator=torch.Generator().manual_seed(config.seed),collate_fn=collate)
    held=torch.utils.data.DataLoader(splits['HELD_OUT'],batch_size=config.batch_size,shuffle=False,collate_fn=collate)
    optimizer=torch.optim.Adam(model.parameters(),lr=config.learning_rate)
    scheduler=torch.optim.lr_scheduler.CosineAnnealingLR(optimizer,T_max=config.epochs)
    for _ in range(config.epochs):
        model.train()
        for x,l,y in train:
            optimizer.zero_grad(set_to_none=True)
            loss=nn.functional.binary_cross_entropy_with_logits(model(x.to(device),l),y.to(device))
            if not torch.isfinite(loss):
                raise RuntimeError('NONFINITE_TRAINING_LOSS')
            loss.backward(); nn.utils.clip_grad_norm_(model.parameters(),1.0,error_if_nonfinite=True)
            optimizer.step()
        scheduler.step()
    metrics=evaluate(model,held,device)
    if not all(math.isfinite(v) for v in metrics.values()):
        raise RuntimeError('NONFINITE_EVALUATION')
    # Serialize only after training and evaluation. Manifest written last.
    output_dir.mkdir(parents=True,exist_ok=False)
    weights=output_dir/'atlas-task-policy-gru-v1.safetensors'
    weight_hash=export_weights(model,weights)
    cpu=AtlasTaskPolicyGRU(len(approval.feature_names),config.hidden_size)
    cpu.load_state_dict(load_file(str(weights),device='cpu'),strict=True); cpu.eval(); model.eval()
    max_delta=0.0
    with torch.no_grad():
        for x,l,_ in held:
            a=cpu(x,l); b=model(x.to(device),l).cpu()
            torch.testing.assert_close(a,b,atol=1e-4,rtol=1e-3)
            max_delta=max(max_delta,float((a-b).abs().max()))
    receipt={'schema':'atlas.task-policy-gru-challenger.v1','status':'EVALUATED_CHALLENGER_NOT_PROMOTED',
             'canonical_authority':False,'mutation_authorized':False,'production_promoted':False,
             'dataset_sha256':digest,'dataset_revision':approval.dataset_revision,
             'feature_schema_revision':approval.feature_schema_revision,'feature_names':list(approval.feature_names),
             'input_encoding':'values_then_availability_mask','architecture':'linear-gru-success-logit',
             'config':vars(config),'weights_file':weights.name,'weights_sha256':weight_hash,
             'eligibility_receipt_sha256':approval.eligibility_receipt_sha256,
             'authorization_receipt_sha256':approval.authorization_receipt_sha256,
             'train_rows':len(splits['TRAIN']),'evaluation':metrics,
             'parity':{'device':config.device,'max_abs_logit_delta':max_delta,'atol':1e-4,'rtol':1e-3,
                       'gpu_cpu_compared':device.type=='cuda'},
             'runtime':{'torch':torch.__version__,'cuda':torch.version.cuda,'cudnn':torch.backends.cudnn.version(),
                        'peak_torch_allocated_bytes':torch.cuda.max_memory_allocated() if device.type=='cuda' else None},
             'optimizer_state_saved':False,'database_writes':0,'online_weight_updates':False}
    (output_dir/'checkpoint-manifest.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
    return receipt
