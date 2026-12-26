"""Versioned names for the Wave 48 diagnostic chain.

WAVE48_RUN=r2 writes and reads `<stem>-r2.<ext>` for files this chain produces.
Unset keeps the original names. Frozen inputs are never renamed.
"""
import os
import re

CHAIN_OUTPUTS = frozenset({
    'wave48-parser-depth-diagnostic-v1.json', 'wave48-parser-depth-features-v1.arrow',
    'wave48-parser-depth-features-v1.json', 'wave48-mrl-feature-diagnostic-v1.json',
    'wave48-mrl-numeric-readback-v1.json', 'wave48-mrl-features-v1.arrow',
    'wave48-mrl-arrow-replay-v1.json', 'wave48-obo-feature-diagnostic-v1.json',
    'wave48-parser-ppr-diagnostic-v2.json', 'wave48-extended-arrow-v1.arrow',
    'wave48-extended-arrow-replay-v1.json',
})


def run_name(name):
    tag = os.environ.get('WAVE48_RUN', '')
    if not tag or name not in CHAIN_OUTPUTS:
        return name
    if not re.fullmatch(r'[a-z0-9]{1,16}', tag):
        raise ValueError('WAVE48_RUN_TAG_INVALID')
    stem, ext = name.rsplit('.', 1)
    return f'{stem}-{tag}.{ext}'
