import { markdownLanguage } from '@codemirror/lang-markdown';

export interface TaskMarker {
  from: number;
  checked: boolean;
}

/**
 * Locate task checkbox markers only at the start of real Markdown list items.
 * Lezer's ListItem/ListMark nodes exclude fenced code, inline code and lookalike
 * text, while the marker offset points directly at the character between [ ].
 */
export function findTaskMarkers(source: string): TaskMarker[] {
  const markers: TaskMarker[] = [];
  const tree = markdownLanguage.parser.parse(source);
  tree.iterate({
    enter(node) {
      if (node.name !== 'ListItem') return;
      const listMark = node.node.getChild('ListMark');
      if (!listMark) return;
      const lineEnd = source.indexOf('\n', listMark.to);
      const line = source.slice(listMark.to, lineEnd < 0 ? source.length : lineEnd).replace(/\r$/, '');
      const match = /^[ \t]+\[([ xX])\](?=[ \t]|$)/.exec(line);
      if (!match) return;
      markers.push({
        from: listMark.to + match[0].indexOf('[') + 1,
        checked: match[1] !== ' ',
      });
    },
  });
  return markers.sort((a, b) => a.from - b.from);
}
