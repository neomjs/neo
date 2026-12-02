# Amber Thread field corners

The two commits show the same edited grid with keyboard focus on Status. The left frame in each row is the reviewed head `561daeff2e`. The right is the repair at `d921634aa9`.

| Scheme | Before | After |
| --- | --- | --- |
| Light | ![Before, square edges on Note and Status](before/fields-light.png) | ![After, curved edges and dark amber on Status](after/fields-light.png) |
| Dark | ![Before, a rectangular inner outline on Status](before/fields-dark.png) | ![After, one gold focus border](after/fields-dark.png) |

Note and Status previously painted a gradient border image over the rounded corners, and the focused inner input had a solid outline. After the repair all three field wrappers reported a 2px/14px radius and no border image. Their inputs reported no outline. Focused Status retained a 1px amber wrapper border, while unfocused Note retained its neutral edge. The locked field provides the comparison for the alternating corner shape.

The original and repaired measurements sit beside the images. Full repaired frames are in [after](after), and the [generated workspace](../consumer) repeats the interactions with the repaired package installed.
