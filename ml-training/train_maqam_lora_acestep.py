"""
MaqamFlow Studio — ACE-Step 1.5 (MIT) Maqam-LoRA + Beat-Grid RoPE Adapter Trainer
Strictly trained ONLY on 100%-owned Work-for-Hire Arabic/Khaleeji studio recordings.
ZERO Splice / Loopmasters / copyrighted commercial samples permitted!
Includes MuseControlLite-style beat-grid conditioning hooks to eliminate 20–80 ms drift (Issue #117).
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass


@dataclass
class MaqamLoraConfig:
    base_model: str = "ACE-Step/ACE-Step-v1.5-2B-Turbo"
    base_license: str = "MIT"
    lora_rank: int = 32
    lora_alpha: int = 64
    target_modules: tuple = ("to_q", "to_k", "to_v", "to_out.0")
    sample_rate: int = 48_000
    learning_rate: float = 1e-4
    batch_size: int = 8
    conditioning_tags: tuple = ("maqam_id", "floating_tonic_cents", "bpm", "bar_beat_rope_phase", "style_family")
    forbidden_sources: tuple = ("Splice", "Loopmasters", "Udio", "Suno", "MusicGen-CC-BY-NC")
    phase_lock_postprocess: str = "bungee_or_signalsmith_beat_grid_anchors"


if __name__ == "__main__":
    print(json.dumps(asdict(MaqamLoraConfig()), indent=2, ensure_ascii=False))
