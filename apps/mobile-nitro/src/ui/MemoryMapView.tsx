import { MemoryMapView as NativeMemoryMapView } from "app-t3uikit";
import { useLayoutEffect, useRef, useState } from "react";
import { registerView, type SharedViewProps, viewPropsSetters } from "nitro-ui-renderer";

interface NativeMemoryMapProps extends SharedViewProps {
  sceneJson?: string;
  minZoom?: number;
  maxZoom?: number;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    MemoryMapView: { view: NativeMemoryMapView; props: NativeMemoryMapProps };
  }
}

const NativeMapHost = registerView("MemoryMapView", () => new NativeMemoryMapView(), {
  ...viewPropsSetters,
  sceneJson: (view, value) => {
    view.sceneJson = value ?? "";
  },
  minZoom: (view, value) => {
    view.minZoom = value ?? 1;
  },
  maxZoom: (view, value) => {
    view.maxZoom = value ?? 1;
  },
});

/** Moves the drawing without a gesture, in points from the view's middle. */
export interface MemoryMapHandle {
  readonly moveTo: (x: number, y: number, k: number) => void;
}

export interface MemoryMapViewProps extends Pick<
  SharedViewProps,
  "layout" | "style" | "isUserInteractionEnabled"
> {
  /** The drawing, as `Modules/T3UIKit/src/MemoryMapView.nitro.ts` describes it. */
  readonly sceneJson: string;
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly handle?: { current: MemoryMapHandle | null };
  readonly onResize?: (width: number, height: number) => void;
  readonly onMove?: (x: number, y: number, k: number) => void;
  readonly onTap?: (x: number, y: number, k: number) => void;
}

/** A natively drawn, pinched and dragged vector drawing. */
export function MemoryMapView(props: MemoryMapViewProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [attach] = useState(() => (view: NativeMemoryMapView | null) => {
    if (view === null) return;
    const handle = latest.current.handle;
    if (handle) handle.current = { moveTo: (x, y, k) => view.moveTo(x, y, k) };
    view.setOnResize((width, height) => latest.current.onResize?.(width, height));
    view.setOnMove((x, y, k) => latest.current.onMove?.(x, y, k));
    view.setOnTap((x, y, k) => latest.current.onTap?.(x, y, k));
    return () => {
      if (handle) handle.current = null;
      view.setOnResize(undefined);
      view.setOnMove(undefined);
      view.setOnTap(undefined);
    };
  });
  return (
    <NativeMapHost
      layout={props.layout}
      style={props.style}
      isUserInteractionEnabled={props.isUserInteractionEnabled}
      sceneJson={props.sceneJson}
      minZoom={props.minZoom}
      maxZoom={props.maxZoom}
      ref={attach}
    />
  );
}
