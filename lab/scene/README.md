# «Scene»: one short ayah over a real landscape (prototype)

The first test video of this look: Ad-Duha 5 over a night-to-dawn time-lapse. Everything that makes it is in `scene.json`: the
colours of the light, the moments it rises, the place and size of every word, and the second each letter is recited.

1. the clip: brought by the «Scene lab» workflow (`footage`), licensed, never in this repo in clear
2. the voice: the same workflow (`voices`) gives the recitation of one ayah in every reciter's voice, with word times
3. `mattes.py`: the sky and the near mountain, measured on the clip
4. `track.py`: the path of the climber's lamp in the footage
5. `text.py`: every word as a mask, in the brand font
6. `engine.py part <first> <last> <file>`: the frames (split it over the processor's cores)
7. `assemble.sh`: joins them, opens on the finished dawn (the cover), adds the recitation

The sky keeps its real stars and the mountain its real light; the gradient behind them is one field of light that rises with the
recitation, mixed in OKLab and grained before it is coloured, so it never bands.
