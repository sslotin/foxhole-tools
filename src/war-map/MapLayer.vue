<!-- Give expensive SVG groups their own render effect without adding an SVG
     element. A stable slot tracks its own inputs, not each cursor/ETA update
     on the surface, and still responds to changes inside reactive records. -->
<template><slot /></template>
