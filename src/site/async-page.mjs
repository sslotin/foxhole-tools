import { defineAsyncComponent, h } from 'vue'

// A failed ES module fetch can stay failed for this document, even after the
// connection recovers. Never reload automatically over an unsaved draft.
export function page(load, placeholder) {
  return defineAsyncComponent({
    loader: async () => (await load()).default,
    delay: placeholder ? 0 : 200,
    loadingComponent: placeholder ?? (() => h('p', { class:'text-page', role:'status' }, 'loading…')),
    errorComponent: () => h('section', { class:'text-page page-failure', role:'alert' }, [
      h('p', 'could not load this page. check your connection, then reload. unsaved changes in this tab will be lost.'),
      h('button', { type:'button', class:'top-action', onClick:() => location.reload() }, 'reload page'),
    ]),
  })
}
