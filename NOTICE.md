# Implementation and comparison notice

This package provides new, narrowly scoped node classes and implementation modules. It does not bundle the original node classes, plugin module loader, custom frontend, cards, or unrelated nodes, and has no runtime dependency on ComfyUI-AusBoss or the earlier NODO derivative package.

Compatibility behavior and numerical formulas were studied against the local ComfyUI-AusBoss 2.30.0 implementation, Copyright (c) 2026 ausboss, MIT licensed. The relevant copyright and permission notice is retained in LICENSE.reference. This is an independently maintained compatibility implementation, not an endorsement by the reference author and not a clean-room development claim.

The supplied workflow is adapted from the user's MiniMax H3 image generation and editing workflow by AusBoss. Its executable prompt templates and special tokens are preserved for output compatibility. The original example prompt is retained as user-supplied workflow data.

ComfyUI and rgthree-comfy are separate projects and are not bundled. Their own licenses apply.

## QuickFree integration

The memory statistics, OS-specific cleanup helpers, toolbar icons, and button behavior are adapted from the user-supplied ComfyUI-QuickFree.zip. Source SHA-256: d274bbac9475344469e527e92c6ba3371b7b1174b4de3aee114e49916ba8682c. The supplied archive contains no separate license or author notice. Formless adds a namespaced route layer and queue-coordinated cleanup; the image algorithms are unchanged. The root MIT notice covers the Formless-authored code and does not assert a license for the separately supplied QuickFree material.
