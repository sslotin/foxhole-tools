// Editorial sources, not inputs to the catalog. Keep preview-only mechanics out of the live advice.
export const reviews = [
  [61, 'Pipe length no longer throttles liquid flow. Extra pipe and Liquid Silos add buffer capacity.'],
  [62, 'Pipeline Valves cannot go on input sockets. Construction Equipment can build emplacements at a Construction Yard.'],
  [63, 'Das Krokodil is for seaport-to-seaport runs. Anti-tank rifles use 14.5 mm, not the old 20 mm label.'],
  [64, 'Stockpiles gained pins and deltas. Retrieve Custom increased from 15 to 30; the old pull-time examples no longer apply.'],
  [65, 'Small-gauge track has a seven-day demolition window, not six hours. Rare Metal can be crated and reserved at depots and seaports.'],
  [66, 'Squad refinery output is shared at that refinery. Resource Transfer Station capacity rose from 15,000 to 30,000.'],
  [67, 'Town Track changed depot layouts. Return Home reserves the original region for two minutes, not a general 15-minute border pass.'],
].map(([update, note]) => ({ update, note, url: `https://www.foxholegame.com/post/update-${update}-release-notes` }))
reviews.push({ update: 68, url: 'https://www.foxholegame.com/post/update-68-dev-branch-released',
  note: 'Dev-branch notes only; final release notes were unavailable during this review. They describe a variable Retrieve Custom maximum for stockpile transfers, so use the amount shown in-game.' })
