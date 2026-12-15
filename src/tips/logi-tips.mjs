import notes from './logi-tips.txt?raw'

// Blank lines separate notes; words and punctuation belong to the author.
export const sections = notes.trim().split(/^--- /m).filter(Boolean).map(block => {
  const [title, ...paragraphs] = block.trim().split(/\r?\n\s*\r?\n/)
  return { title, id: title.toLowerCase().replace(/\W+/g, '-'), tips: paragraphs }
})
export const tips = sections.flatMap(section => section.tips)
