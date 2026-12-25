"use client";

import { ReactNode, useEffect, useRef } from "react";

export interface FlowNode {
  id: string;
  title: string;
  detail?: ReactNode;
  /** Shown faded, because it is not part of what is selected. */
  faded?: boolean;
  onSelect?: () => void;
  selected?: boolean;
}

export interface FlowLink {
  from: string;
  to: string;
  kind?: "alert" | "rollback";
}

const WIDTH = 200;
const HEIGHT = 74;
const GAP_X = 64;
const GAP_Y = 16;
const PAD = 8;
const SIDE = 36; // room beside the nodes, and
const DETOUR = 24; // below them, for links that go backwards
const LANE = 7; // between two such links

/**
 * Nodes in columns, with arrows from left to right. Nodes are real buttons, so
 * the graph works with a keyboard and a screen reader; arrows are decoration
 * and their meaning has to be in the text next to the graph as well.
 */
export default function FlowGraph({
  label,
  columns,
  links,
  startAtEnd,
}: {
  label: string;
  columns: FlowNode[][];
  links: FlowLink[];
  /** Scroll to the last column first, for chains that end with the newest. */
  startAtEnd?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (startAtEnd && box.current) box.current.scrollLeft = box.current.scrollWidth;
  }, [startAtEnd]);

  const columnOf = new Map(columns.flatMap((nodes, column) => nodes.map((n) => [n.id, column] as const)));
  const isBackward = ({ from, to }: FlowLink) => (columnOf.get(to) ?? 0) <= (columnOf.get(from) ?? -1);
  const backward = links.filter((l) => columnOf.has(l.to) && isBackward(l));
  const side = backward.length ? SIDE : PAD;

  const inner = Math.max(...columns.map((c) => c.length * (HEIGHT + GAP_Y) - GAP_Y));
  const place = new Map<string, { x: number; y: number; column: number; faded?: boolean }>();
  columns.forEach((nodes, column) => {
    const top = PAD + (inner - (nodes.length * (HEIGHT + GAP_Y) - GAP_Y)) / 2;
    nodes.forEach((node, row) =>
      place.set(node.id, {
        x: side + column * (WIDTH + GAP_X), y: top + row * (HEIGHT + GAP_Y), column, faded: node.faded,
      })
    );
  });

  const drawn = links.flatMap((link) => {
    const from = place.get(link.from);
    const to = place.get(link.to);
    return from && to ? [{ ...link, a: from, b: to }] : [];
  });
  const width = side * 2 + columns.length * (WIDTH + GAP_X) - GAP_X;
  const height = PAD * 2 + inner + (backward.length ? DETOUR + backward.length * LANE : 0);

  return (
    <div className="flow" ref={box} role="group" aria-label={label} tabIndex={0}>
      <div style={{ position: "relative", width, height }}>
        <svg width={width} height={height} aria-hidden="true">
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 8 4 0 8z" fill="context-stroke" />
            </marker>
          </defs>
          {drawn.map(({ a, b, kind, from, to }) => {
            const lane = backward.findIndex((l) => l.from === from && l.to === to && l.kind === kind);
            const mid = HEIGHT / 2;
            const path =
              lane < 0
                ? `M${a.x + WIDTH} ${a.y + mid} C${a.x + WIDTH + GAP_X / 2} ${a.y + mid} ${b.x - GAP_X / 2} ${b.y + mid} ${b.x - 1} ${b.y + mid}`
                : // Around the nodes, never behind one: that would look like a link to it
                  `M${a.x + WIDTH} ${a.y + mid} h16 V${height - PAD - lane * LANE} H${b.x - 24 - (lane % 2) * 5} V${b.y + mid} H${b.x - 1}`;
            return (
              <path
                key={`${from}-${to}-${kind}`}
                d={path}
                className={[kind, (a.faded || b.faded) && "faded"].filter(Boolean).join(" ")}
                markerEnd="url(#arrow)"
              />
            );
          })}
        </svg>
        {columns.flat().map((node) => {
          const { x, y } = place.get(node.id)!;
          const props = {
            className: `node${node.faded ? " faded" : ""}`,
            style: { left: x, top: y, width: WIDTH, height: HEIGHT },
            title: node.title,
          };
          const content = (
            <>
              <span className="name">{node.title}</span>
              {node.detail && <span className="small">{node.detail}</span>}
            </>
          );
          return node.onSelect ? (
            <button key={node.id} type="button" aria-pressed={!!node.selected} onClick={node.onSelect} {...props}>
              {content}
            </button>
          ) : (
            <div key={node.id} {...props}>{content}</div>
          );
        })}
      </div>
    </div>
  );
}
