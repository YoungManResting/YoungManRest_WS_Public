import { Clock, Container, Ctx } from "@milkdown/ctx";
import {
  config,
  editorViewCtx,
  init,
  parser,
  parserCtx,
  remarkStringifyOptionsCtx,
  schema,
  schemaCtx,
  serializer,
  serializerCtx,
} from "@milkdown/core";
import {
  remarkAddOrderInListPlugin,
  remarkHtmlTransformer,
  remarkInlineLinkPlugin,
  remarkLineBreak,
  remarkMarker,
  schema as commonmarkSchema,
} from "@milkdown/preset-commonmark";
import {
  remarkGFMPlugin,
  schema as gfmSchema,
} from "@milkdown/preset-gfm";
import {
  prosemirrorToYDoc,
  yXmlFragmentToProseMirrorRootNode,
} from "y-prosemirror";

const eventBus = new EventTarget();
globalThis.addEventListener ??= eventBus.addEventListener.bind(eventBus);
globalThis.removeEventListener ??= eventBus.removeEventListener.bind(eventBus);
globalThis.dispatchEvent ??= eventBus.dispatchEvent.bind(eventBus);

if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, options = {}) {
      super(type);
      this.detail = options.detail;
    }
  };
}

const context = await createMarkdownContext();

export function markdownToYDoc(markdown) {
  return prosemirrorToYDoc(context.get(parserCtx)(markdown));
}

export function yDocToMarkdown(document) {
  const node = yXmlFragmentToProseMirrorRootNode(
    document.getXmlFragment("prosemirror"),
    context.get(schemaCtx),
  );
  return context.get(serializerCtx)(node);
}

async function createMarkdownContext() {
  const ctx = new Ctx(new Container(), new Clock());
  const plugins = [
    schema,
    parser,
    serializer,
    init({}),
    config((pluginContext) => {
      pluginContext.inject(editorViewCtx, { state: { doc: { lastChild: null } } });
      pluginContext.update(remarkStringifyOptionsCtx, (previous) => ({
        ...previous,
        bullet: "-",
        rule: "-",
      }));
      pluginContext.set(remarkGFMPlugin.options.key, { tablePipeAlign: false });
    }),
    commonmarkSchema,
    gfmSchema,
    remarkAddOrderInListPlugin,
    remarkInlineLinkPlugin,
    remarkLineBreak,
    remarkHtmlTransformer,
    remarkMarker,
    remarkGFMPlugin,
  ].flat(2);

  const handlers = plugins.map((plugin) => plugin(ctx));
  await Promise.all(handlers.map((handler) => handler()));
  return ctx;
}
