import pytest

from atlas_graph_runtime.packed_feature_block_v1 import pack_bits_lsb0_v1, unpack_bit_lsb0_v1


@pytest.mark.parametrize('count', [1, 8, 17, 33])
def test_lsb0_and_redis_msb0_boundary(count):
    positions = {i for i in (0, 1, 7, 8, 15, 16, count - 1) if i < count}
    bits = [i in positions for i in range(count)]
    packed = pack_bits_lsb0_v1(bits)
    assert [unpack_bit_lsb0_v1(packed, i, count) for i in range(count)] == bits
    if count % 8:
        assert packed[-1] >> (count % 8) == 0
    # Redis SETBIT addresses the most significant bit first within each byte.
    redis_bytes = bytearray(len(packed))
    for i in positions:
        redis_bytes[i // 8] |= 1 << (7 - i % 8)
    reverse = lambda b: int(f'{b:08b}'[::-1], 2)
    assert bytes(map(reverse, redis_bytes)) == packed
