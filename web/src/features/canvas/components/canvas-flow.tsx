"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  MiniMap,
  ControlButton,
  Controls,
  ConnectionMode,
  SelectionMode,
  BaseEdge,
  getBezierPath,
  Position,
  useReactFlow,
  useNodesInitialized,
  useStoreApi,
  type Viewport,
  type Node,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  type NodeTypes,
  type Connection,
  type OnNodeDrag,
  type OnConnectStart,
  type OnConnectEnd,
  type OnNodesChange,
  type OnMove,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./canvas-flow.css";
import { Eye, EyeOff } from "lucide-react";

import type { CanvasBackgroundMode } from "@/shared/lib/canvas-theme";
import { CANVAS_CONNECTION_HANDLE_OFFSET, CANVAS_CONNECTION_RAIL_SIZE } from "../constants";
import { isBackgroundNode } from "../domain/canvas-node";
import { isFrameEnclosedByRectangle } from "../domain/canvas-page-node";
import {
  CANVAS_SELECTION_FRAME_PADDING_BOTTOM,
  CANVAS_SELECTION_FRAME_PADDING_X,
  computeSelectionFrameTopPadding,
} from "../domain/canvas-selection-batch";
import type { CanvasNode } from "../types";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { CanvasAlignmentGuides } from "./canvas-alignment-guides";
import { getCanvasControlStyleVars } from "./canvas-flow-theme";
import { useCanvasTheme } from "./canvas-theme-provider";

export type CanvasFlowHandle = {
  setViewport: (viewport: Viewport, options?: { duration?: number }) => void;
  moveNodes: (positionsById: ReadonlyMap<string, { x: number; y: number }>) => void;
  setLinkedMovingNodes: (nodeIds: ReadonlySet<string> | null) => void;
};

type CanvasFlowProps = {
  defaultViewport?: Viewport;
  backgroundMode?: CanvasBackgroundMode;
  alignmentGuidesEnabled?: boolean;
  onViewportMove?: (viewport: Viewport) => void;
  onViewportCommit?: (viewport: Viewport) => void;
  onMoveStart?: () => void;
  nodes?: Node<any>[];
  edges?: Edge[];
  onNodesChange?: OnNodesChange;
  onEdgesChange?: (changes: any[]) => void;
  onConnect?: (connection: Connection) => void;
  onConnectStart?: OnConnectStart;
  onConnectEnd?: OnConnectEnd;
  onSelectionChange?: (nodeIds: string[], edgeIds: string[]) => void;
  onSelectionStart?: () => void;
  onSelectionEnd?: () => void;
  onNodeMouseDown?: (event: React.MouseEvent, nodeId: string) => void;
  onNodeClick?: (event: React.MouseEvent, nodeId: string) => void;
  onNodeDoubleClick?: (event: React.MouseEvent, nodeId: string) => void;
  onNodeDragStart?: OnNodeDrag;
  onNodeDragStop?: (event: MouseEvent | TouchEvent, node: Node, nodes: Node[]) => void;
  onNodeDrag?: OnNodeDrag;
  onSelectionDragStart?: () => void;
  onSelectionDragStop?: () => void;
  onNodeContextMenu?: (event: React.MouseEvent, nodeId: string) => void;
  onSelectionContextMenu?: (event: React.MouseEvent, nodeIds: string[]) => void;
  onEdgeClick?: (event: React.MouseEvent, edgeId: string) => void;
  onEdgeContextMenu?: (event: React.MouseEvent, edgeId: string) => void;
  onPaneClick?: () => void;
  onPaneContextMenu?: (event: React.MouseEvent | MouseEvent) => void;
  nodeTypes?: NodeTypes;
  children?: ReactNode;
};

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 5;
const FAR_LOD_ZOOM_THRESHOLD = 0.35;
const CANVAS_EDGE_STROKE_WIDTH = 2.5;
// 使用归一化路径长度，让每条连线始终显示三段光带。
const CANVAS_EDGE_FLOW_DURATION_SECONDS = 3.2;
const CANVAS_EDGE_FLOW_PERIOD = 1 / 3;
const CANVAS_EDGE_DROPLET_MAX_LENGTH = 0.096;
// 多层同相位叠画形成「尾部细淡、头部圆润加粗」的水滴流动轨迹，沿贝塞尔曲线自然弯曲。
const CANVAS_EDGE_DROPLET_LAYERS = [
  { length: 0.096, strokeWidth: 1.4, opacity: 0.24 },
  { length: 0.072, strokeWidth: 2.2, opacity: 0.44 },
  { length: 0.048, strokeWidth: 3.1, opacity: 0.66 },
  { length: 0.026, strokeWidth: 4.1, opacity: 0.86 },
  { length: 0.008, strokeWidth: 5.0, opacity: 1 },
] as const;
// 仅允许左键和中键拖动画布，避免右键进入 d3-zoom 平移流程导致轻微抖动就吞掉右键菜单。
const CANVAS_PAN_ON_DRAG = [0, 1];
const CANVAS_SELECTION_KEY_CODES = ["Control", "Meta"];
const CANVAS_PRO_OPTIONS = { hideAttribution: true };
const CANVAS_MINIMAP_VISIBLE_STORAGE_KEY = "novanova:canvas:minimap_visible";
// React Flow 以热区外缘作为线端；收回热区半径与外移距离后，线条落到节点边缘上。
const CANVAS_CONNECTION_HANDLE_RADIUS = CANVAS_CONNECTION_RAIL_SIZE / 2 + CANVAS_CONNECTION_HANDLE_OFFSET;

const CanvasConnectionEdge = memo(function CanvasConnectionEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  labelStyle,
  labelShowBg,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
  style,
  markerEnd,
  markerStart,
  pathOptions,
  interactionWidth,
}: EdgeProps) {
  const theme = useCanvasTheme();
  const edgeFlowEnabled = useCanvasUiStore((state) => state.edgeFlowEnabled);
  const source = moveConnectionAnchorToNodeEdge(sourceX, sourceY, sourcePosition);
  const target = moveConnectionAnchorToNodeEdge(targetX, targetY, targetPosition);
  const [path, labelX, labelY] = getBezierPath({
    sourceX: source.x,
    sourceY: source.y,
    targetX: target.x,
    targetY: target.y,
    sourcePosition,
    targetPosition,
    curvature: pathOptions?.curvature,
  });

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        labelX={labelX}
        labelY={labelY}
        label={label}
        labelStyle={labelStyle}
        labelShowBg={labelShowBg}
        labelBgStyle={labelBgStyle}
        labelBgPadding={labelBgPadding}
        labelBgBorderRadius={labelBgBorderRadius}
        className="canvas-edge-base"
        style={style}
        markerEnd={markerEnd}
        markerStart={markerStart}
        interactionWidth={interactionWidth}
      />
      {edgeFlowEnabled ? (
        <g className="canvas-edge-flow-group" pointerEvents="none" aria-hidden="true">
          {CANVAS_EDGE_DROPLET_LAYERS.map((layer) => (
            <path
              key={layer.length}
              d={path}
              pathLength={1}
              fill="none"
              stroke={theme.node.activeStroke}
              strokeOpacity={layer.opacity}
              strokeWidth={layer.strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${layer.length} ${(CANVAS_EDGE_FLOW_PERIOD - layer.length).toFixed(4)}`}
              style={{ animationDelay: `${-((CANVAS_EDGE_DROPLET_MAX_LENGTH - layer.length) * CANVAS_EDGE_FLOW_DURATION_SECONDS).toFixed(4)}s` }}
              className="canvas-edge-flow"
            />
          ))}
        </g>
      ) : null}
    </>
  );
});

const canvasEdgeTypes: EdgeTypes = { canvasConnection: CanvasConnectionEdge };

/** React Flow 默认以连接点外缘作为线端；收回半径后线条贴合节点边缘。 */
function moveConnectionAnchorToNodeEdge(x: number, y: number, position: Position) {
  switch (position) {
    case Position.Left:
      return { x: x + CANVAS_CONNECTION_HANDLE_RADIUS, y };
    case Position.Right:
      return { x: x - CANVAS_CONNECTION_HANDLE_RADIUS, y };
    case Position.Top:
      return { x, y: y + CANVAS_CONNECTION_HANDLE_RADIUS };
    case Position.Bottom:
      return { x, y: y - CANVAS_CONNECTION_HANDLE_RADIUS };
  }
}

const canvasWheelIgnoreSelector =
  "[data-canvas-no-zoom],.ant-modal,.ant-popover,.ant-dropdown,.ant-select-dropdown,.ant-picker-dropdown,input,textarea,select,[contenteditable='true']";

function readCanvasMiniMapVisible() {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(CANVAS_MINIMAP_VISIBLE_STORAGE_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}

function saveCanvasMiniMapVisible(visible: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CANVAS_MINIMAP_VISIBLE_STORAGE_KEY, String(visible));
  } catch {
    // 本地存储不可用时，仅保留当前会话中的显示状态。
  }
}

export const CanvasFlow = memo(forwardRef<CanvasFlowHandle, CanvasFlowProps>(function CanvasFlow({
  defaultViewport = { x: 0, y: 0, zoom: 1 },
  backgroundMode = "dots",
  alignmentGuidesEnabled = true,
  onViewportMove,
  onViewportCommit,
  onMoveStart,
  nodes = [],
  edges = [],
  onNodesChange,
  onEdgesChange,
  onConnect,
  onConnectStart,
  onConnectEnd,
  onSelectionChange,
  onSelectionStart,
  onSelectionEnd,
  onNodeMouseDown,
  onNodeClick,
  onNodeDoubleClick,
  onNodeDragStart,
  onNodeDragStop,
  onNodeDrag,
  onSelectionDragStart,
  onSelectionDragStop,
  onNodeContextMenu,
  onSelectionContextMenu,
  onEdgeClick,
  onEdgeContextMenu,
  onPaneClick,
  onPaneContextMenu,
  nodeTypes,
  children,
}: CanvasFlowProps, ref: Ref<CanvasFlowHandle>) {
  const translate = useTranslation();
  const theme = useCanvasTheme();
  const nodeTitleFontSize = useCanvasUiStore((state) => state.nodeTitleFontSize);
  const controlStyles = useMemo(() => getCanvasControlStyleVars(theme), [theme]);
  const edgeStroke = theme.node.stroke;
  const canvasEdgeStyle = useMemo(() => ({ stroke: edgeStroke, strokeWidth: CANVAS_EDGE_STROKE_WIDTH }), [edgeStroke]);
  const defaultEdgeOptions = useMemo(() => ({ style: canvasEdgeStyle }), [canvasEdgeStyle]);
  const miniMapStyle = useMemo(() => ({ background: theme.canvas.background }), [theme.canvas.background]);
  const miniMapMaskColor = `${theme.canvas.background}99`;
  const wrapperStyle = useMemo(
    () =>
      ({
        background: theme.canvas.backgroundGradient,
        "--canvas-edge-stroke": edgeStroke,
        "--canvas-selection-pad-top": `${computeSelectionFrameTopPadding(nodeTitleFontSize)}px`,
        "--canvas-selection-pad-x": `${CANVAS_SELECTION_FRAME_PADDING_X}px`,
        "--canvas-selection-pad-bottom": `${CANVAS_SELECTION_FRAME_PADDING_BOTTOM}px`,
        "--xy-selection-background-color": theme.canvas.selectionFill,
        "--xy-selection-border": `1px dashed ${theme.canvas.selectionStroke}`,
      }) as CSSProperties,
    [edgeStroke, nodeTitleFontSize, theme.canvas.backgroundGradient, theme.canvas.selectionFill, theme.canvas.selectionStroke],
  );
  const wrapperRef = useRef<HTMLDivElement>(null);
  const initialNodesRef = useRef(nodes);
  const initialEdgesRef = useRef(edges);
  const initialViewportRef = useRef(defaultViewport);
  const lastLodFarRef = useRef<boolean | null>(null);
  const lastZoomCssRef = useRef<number | null>(null);
  const interactingSourcesRef = useRef<Set<"move" | "nodeDrag" | "selectionDrag">>(new Set());
  const [showMiniMap, setShowMiniMap] = useState(true);
  const [nodesReadyForSelection, setNodesReadyForSelection] = useState(false);
  const rectangleSelectionInProgressRef = useRef(false);
  const pendingSelectionRef = useRef<{ nodeIds: string[]; edgeIds: string[] } | null>(null);
  const clearAlignmentGuidesRef = useRef<(() => void) | null>(null);
  const resolveNodePositionRef = useRef<((nodeId: string) => { x: number; y: number } | undefined) | null>(null);

  const syncDraggedNode = useCallback((node: Node): Node => {
    const snapped = resolveNodePositionRef.current?.(node.id);
    if (!snapped || (snapped.x === node.position.x && snapped.y === node.position.y)) return node;
    return { ...node, position: snapped };
  }, []);

  const syncDraggedNodes = useCallback(
    (node: Node, draggedNodes: Node[]): [Node, Node[]] => [
      syncDraggedNode(node),
      draggedNodes.map(syncDraggedNode),
    ],
    [syncDraggedNode],
  );

  const syncLod = useCallback((zoom: number) => {
    const el = wrapperRef.current;
    const clampedZoom = Math.max(0.25, Math.min(MAX_ZOOM, zoom));
    if (el && lastZoomCssRef.current !== clampedZoom) {
      lastZoomCssRef.current = clampedZoom;
      el.style.setProperty("--canvas-zoom", String(clampedZoom));
    }
    const isFar = zoom < FAR_LOD_ZOOM_THRESHOLD;
    if (lastLodFarRef.current === isFar) return;
    lastLodFarRef.current = isFar;
    if (el) el.dataset.canvasLod = isFar ? "far" : "normal";
  }, []);

  const setInteracting = useCallback((source: "move" | "nodeDrag" | "selectionDrag", active: boolean) => {
    const sources = interactingSourcesRef.current;
    if (active) sources.add(source);
    else sources.delete(source);
    const el = wrapperRef.current;
    if (!el) return;
    if (sources.size > 0) el.dataset.canvasInteracting = "true";
    else delete el.dataset.canvasInteracting;
  }, []);

  useEffect(() => {
    syncLod(initialViewportRef.current.zoom);
  }, [syncLod]);

  const handleMoveStart = useCallback(() => {
    setInteracting("move", true);
    onMoveStart?.();
  }, [onMoveStart, setInteracting]);

  const handleMove = useCallback<OnMove>(
    (_event, nextViewport) => {
      syncLod(nextViewport.zoom);
      onViewportMove?.(nextViewport);
    },
    [onViewportMove, syncLod],
  );

  const handleMoveEnd = useCallback<OnMove>(
    (_event, nextViewport) => {
      setInteracting("move", false);
      syncLod(nextViewport.zoom);
      onViewportCommit?.(nextViewport);
    },
    [onViewportCommit, setInteracting, syncLod],
  );

  const handleSelectionChange = useCallback(
    ({ nodes: selectedNodes, edges: selectedEdges }: { nodes: Node[]; edges: Edge[] }) => {
      const selection = {
        nodeIds: selectedNodes.map((node) => node.id),
        edgeIds: selectedEdges.map((edge) => edge.id),
      };
      if (rectangleSelectionInProgressRef.current) {
        pendingSelectionRef.current = selection;
        return;
      }
      onSelectionChange?.(selection.nodeIds, selection.edgeIds);
    },
    [onSelectionChange],
  );

  const handleSelectionStart = useCallback(() => {
    rectangleSelectionInProgressRef.current = true;
    pendingSelectionRef.current = null;
    onSelectionStart?.();
  }, [onSelectionStart]);

  const handleSelectionEnd = useCallback(() => {
    rectangleSelectionInProgressRef.current = false;
    const selection = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    if (selection) onSelectionChange?.(selection.nodeIds, selection.edgeIds);
    onSelectionEnd?.();
  }, [onSelectionChange, onSelectionEnd]);

  const handleSelectionDragStart = useCallback(() => {
    setInteracting("selectionDrag", true);
    onSelectionDragStart?.();
  }, [onSelectionDragStart, setInteracting]);

  const handleSelectionDragStop = useCallback(() => {
    clearAlignmentGuidesRef.current?.();
    setInteracting("selectionDrag", false);
    onSelectionDragStop?.();
  }, [onSelectionDragStop, setInteracting]);

  const handleNodesInitializedChange = useCallback((nodesInitialized: boolean) => {
    setNodesReadyForSelection((current) => (current === nodesInitialized ? current : nodesInitialized));
  }, []);

  const handleNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault();
      event.stopPropagation();
      onNodeContextMenu?.(event, node.id);
    },
    [onNodeContextMenu],
  );

  const handleSelectionContextMenu = useCallback(
    (event: React.MouseEvent, selectedNodes: Node[]) => {
      event.preventDefault();
      event.stopPropagation();
      onSelectionContextMenu?.(event, selectedNodes.map((node) => node.id));
    },
    [onSelectionContextMenu],
  );

  const handleEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.preventDefault();
      event.stopPropagation();
      onEdgeContextMenu?.(event, edge.id);
    },
    [onEdgeContextMenu],
  );

  const handleEdgeClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.stopPropagation();
      onEdgeClick?.(event, edge.id);
    },
    [onEdgeClick],
  );

  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      onNodeClick?.(event, node.id);
    },
    [onNodeClick],
  );
  const handleNodeDoubleClick = useCallback((event: React.MouseEvent, node: Node) => {
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, select, button, a, [contenteditable='true'], [data-background-label], .react-flow__resize-control")) return;
    onNodeDoubleClick?.(event, node.id);
  }, [onNodeDoubleClick]);

  const handleNodeMouseDownCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!event.ctrlKey || !event.shiftKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const nodeElement = target?.closest(".react-flow__node");
      const nodeId = nodeElement?.getAttribute("data-id");
      if (!nodeId) return;

      event.preventDefault();
      event.stopPropagation();
      onNodeMouseDown?.(event, nodeId);
    },
    [onNodeMouseDown],
  );

  const handlePaneClick = useCallback(() => {
    onPaneClick?.();
  }, [onPaneClick]);

  const handlePaneContextMenu = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      event.preventDefault();
      onPaneContextMenu?.(event);
    },
    [onPaneContextMenu],
  );

  const handleToggleMiniMap = useCallback(() => {
    setShowMiniMap((current) => {
      const next = !current;
      saveCanvasMiniMapVisible(next);
      return next;
    });
  }, []);

  const handleNodeDragStart = useCallback<OnNodeDrag>(
    (event, node, nodes) => {
      setInteracting("nodeDrag", true);
      onNodeDragStart?.(event, node, nodes);
    },
    [onNodeDragStart, setInteracting],
  );

  const handleNodeDrag = useCallback<OnNodeDrag>(
    (event, node, draggedNodes) => {
      if (!onNodeDrag) return;
      // XYDrag 回调携带的是吸附前的原始 dragItem 坐标，需从 nodeLookup 读取经 middleware 吸附后的最新坐标。
      const [syncedNode, syncedNodes] = syncDraggedNodes(node, draggedNodes);
      onNodeDrag(event, syncedNode, syncedNodes);
    },
    [onNodeDrag, syncDraggedNodes],
  );

  const handleNodeDragStop = useCallback<OnNodeDrag>(
    (event, node, draggedNodes) => {
      clearAlignmentGuidesRef.current?.();
      setInteracting("nodeDrag", false);
      if (!onNodeDragStop) return;
      const [syncedNode, syncedNodes] = syncDraggedNodes(node, draggedNodes);
      onNodeDragStop(event, syncedNode, syncedNodes);
    },
    [onNodeDragStop, setInteracting, syncDraggedNodes],
  );

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const preventWheel = (e: WheelEvent) => {
      const target = e.target as Element | null;
      if (target?.closest(canvasWheelIgnoreSelector)) {
        // 阻止滚轮触发画布缩放，保留输入框和浮层自身的原生滚动。
        e.stopPropagation();
      }
    };
    el.addEventListener("wheel", preventWheel, { passive: false, capture: true } as AddEventListenerOptions);
    return () => el.removeEventListener("wheel", preventWheel, { capture: true } as EventListenerOptions);
  }, []);

  useEffect(() => {
    setShowMiniMap(readCanvasMiniMapVisible());
  }, []);

  return (
    <div
      ref={wrapperRef}
      className="h-full w-full"
      style={wrapperStyle}
      onMouseDownCapture={handleNodeMouseDownCapture}
    >
      <ReactFlow
        defaultViewport={initialViewportRef.current}
        defaultNodes={initialNodesRef.current}
        defaultEdges={initialEdgesRef.current}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        defaultEdgeOptions={defaultEdgeOptions}
        connectionLineStyle={canvasEdgeStyle}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        connectionMode={ConnectionMode.Loose}
        onMoveStart={handleMoveStart}
        onMove={handleMove}
        onMoveEnd={handleMoveEnd}
        onSelectionChange={handleSelectionChange}
        onSelectionStart={handleSelectionStart}
        onSelectionEnd={handleSelectionEnd}
        onSelectionDragStart={handleSelectionDragStart}
        onSelectionDragStop={handleSelectionDragStop}
        onNodeClick={handleNodeClick}
        onNodeDoubleClick={handleNodeDoubleClick}
        onNodeContextMenu={handleNodeContextMenu}
        onSelectionContextMenu={handleSelectionContextMenu}
        onEdgeClick={handleEdgeClick}
        onEdgeContextMenu={handleEdgeContextMenu}
        onPaneClick={handlePaneClick}
        onPaneContextMenu={handlePaneContextMenu}
        onNodeDragStart={handleNodeDragStart}
        onNodeDragStop={handleNodeDragStop}
        onNodeDrag={handleNodeDrag}
        nodeTypes={nodeTypes}
        edgeTypes={canvasEdgeTypes}
        fitView={false}
        nodesDraggable={true}
        deleteKeyCode={null}
        nodesConnectable={true}
        connectionRadius={30}
        elementsSelectable={nodesReadyForSelection}
        panOnDrag={CANVAS_PAN_ON_DRAG}
        selectionKeyCode={CANVAS_SELECTION_KEY_CODES}
        selectionMode={SelectionMode.Partial}
        zoomOnScroll={true}
        zoomOnDoubleClick={false}
        proOptions={CANVAS_PRO_OPTIONS}
      >
        <CanvasFlowGraphSync
          handleRef={ref}
          nodes={nodes}
          edges={edges}
          onNodesInitializedChange={handleNodesInitializedChange}
          onLodSync={syncLod}
          resolveNodePositionRef={resolveNodePositionRef}
        />
        {backgroundMode !== "blank" ? (
          <Background variant={BackgroundVariant.Dots} color={theme.canvas.dot} gap={24} size={1.5} />
        ) : null}
        <CanvasAlignmentGuides enabled={alignmentGuidesEnabled} clearRef={clearAlignmentGuidesRef} />
        {showMiniMap ? (
          <MiniMap
            style={miniMapStyle}
            maskColor={miniMapMaskColor}
            nodeColor={theme.node.fill}
            nodeStrokeColor={theme.node.stroke}
          />
        ) : null}
        <Controls style={controlStyles}>
          <ControlButton
            onClick={handleToggleMiniMap}
            title={showMiniMap ? translate("canvas.hideMinimap") : translate("canvas.showMinimap")}
            aria-label={showMiniMap ? translate("canvas.hideMinimap") : translate("canvas.showMinimap")}
          >
            {showMiniMap ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </ControlButton>
        </Controls>
        {children}
      </ReactFlow>
    </div>
  );
}));

function areEdgesEquivalent(previousEdges: Edge[], nextEdges: Edge[]): boolean {
  if (previousEdges.length !== nextEdges.length) return false;
  for (let index = 0; index < nextEdges.length; index += 1) {
    const previous = previousEdges[index];
    const next = nextEdges[index];
    if (
      previous.id !== next.id
      || previous.source !== next.source
      || previous.target !== next.target
      || previous.sourceHandle !== next.sourceHandle
      || previous.targetHandle !== next.targetHandle
      || previous.hidden !== next.hidden
    ) {
      return false;
    }
  }
  return true;
}

function CanvasFlowGraphSync({
  handleRef,
  nodes,
  edges,
  onNodesInitializedChange,
  onLodSync,
  resolveNodePositionRef,
}: {
  handleRef: Ref<CanvasFlowHandle>;
  nodes: Node<any>[];
  edges: Edge[];
  onNodesInitializedChange: (nodesInitialized: boolean) => void;
  onLodSync: (zoom: number) => void;
  resolveNodePositionRef: React.MutableRefObject<((nodeId: string) => { x: number; y: number } | undefined) | null>;
}) {
  const store = useStoreApi();
  const { getNodes, getEdges, setNodes, setEdges, setViewport } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const linkedMovingNodeIdsRef = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const resolver = (nodeId: string) => store.getState().nodeLookup.get(nodeId)?.position;
    resolveNodePositionRef.current = resolver;
    return () => {
      if (resolveNodePositionRef.current === resolver) resolveNodePositionRef.current = null;
    };
  }, [resolveNodePositionRef, store]);

  useEffect(() => {
    let filteringSelection = false;
    return store.subscribe((state) => {
      if (filteringSelection) return;
      if (state.userSelectionActive && state.userSelectionRect) {
        const [translateX, translateY, zoom] = state.transform;
        const safeZoom = Math.max(zoom, 0.05);
        const selectionRect = {
          left: (state.userSelectionRect.x - translateX) / safeZoom,
          top: (state.userSelectionRect.y - translateY) / safeZoom,
          right: (state.userSelectionRect.x + state.userSelectionRect.width - translateX) / safeZoom,
          bottom: (state.userSelectionRect.y + state.userSelectionRect.height - translateY) / safeZoom,
        };
        const selectionChanges: Array<{ id: string; type: "select"; selected: boolean }> = [];
        for (const node of state.nodes) {
          const nodeData = node.data as CanvasNode | undefined;
          if (!nodeData || !isBackgroundNode(nodeData)) continue;
          if (node.hidden || (node.selectable ?? state.elementsSelectable) === false) continue;
          const internalNode = state.nodeLookup.get(node.id);
          const position = internalNode?.internals.positionAbsolute ?? node.position;
          const width =
            readPositiveDimension(internalNode?.measured?.width)
            ?? readPositiveDimension(internalNode?.style?.width)
            ?? readPositiveDimension(node.style?.width)
            ?? readPositiveDimension(nodeData.frame?.width);
          const height =
            readPositiveDimension(internalNode?.measured?.height)
            ?? readPositiveDimension(internalNode?.style?.height)
            ?? readPositiveDimension(node.style?.height)
            ?? readPositiveDimension(nodeData.frame?.height);
          if (width === null || height === null) continue;
          // 双向同步背景板选中态：未完整包裹时取消选中，从外部拉框扩大至完整包裹时补发选中。
          const shouldBeSelected = isFrameEnclosedByRectangle(
            { x: position.x, y: position.y, width, height },
            selectionRect,
          );
          if (Boolean(node.selected) !== shouldBeSelected) {
            selectionChanges.push({ id: node.id, type: "select", selected: shouldBeSelected });
          }
        }
        if (selectionChanges.length > 0) {
          filteringSelection = true;
          try {
            state.triggerNodeChanges(selectionChanges);
          } finally {
            filteringSelection = false;
          }
        }
        return;
      }
      if (!state.userSelectionActive && state.nodesSelectionActive && !state.nodes.some((node) => node.selected)) {
        filteringSelection = true;
        try {
          store.setState({ nodesSelectionActive: false });
        } finally {
          filteringSelection = false;
        }
      }
    });
  }, [store]);

  useImperativeHandle(
    handleRef,
    () => ({
      setViewport: (viewport, options) => {
        // 带动画过渡时交由 onMove/onMoveEnd 随插值帧更新 LOD，避免首帧闪跳。
        if (!(options?.duration && options.duration > 0)) {
          onLodSync(viewport.zoom);
        }
        void setViewport(viewport, options);
      },
      moveNodes: (positionsById) => {
        if (positionsById.size === 0) return;
        setNodes((current) => {
          let changed = false;
          const next = current.map((node) => {
            const targetPosition = positionsById.get(node.id);
            if (!targetPosition) return node;
            if (node.position.x === targetPosition.x && node.position.y === targetPosition.y) return node;
            changed = true;
            return { ...node, position: targetPosition };
          });
          return changed ? next : current;
        });
      },
      setLinkedMovingNodes: (nodeIds) => {
        linkedMovingNodeIdsRef.current = nodeIds ? new Set(nodeIds) : new Set();
      },
    }),
    [onLodSync, setNodes, setViewport],
  );

  useEffect(() => {
    onNodesInitializedChange(nodesInitialized);
  }, [nodesInitialized, onNodesInitializedChange]);

  useEffect(() => {
    // React Flow 只在节点对象引用不变时复用内部节点，整批替换会丢掉已测量尺寸和连接点范围，
    // 导致节点短暂 visibility:hidden、连线锚点丢失而闪烁。若所有节点均无实质变化则跳过 setNodes。
    const previousNodes = getNodes();
    const previousById = new Map(previousNodes.map((node) => [node.id, node]));
    const linkedMovingNodeIds = linkedMovingNodeIdsRef.current;
    let hasChanges = previousNodes.length !== nodes.length;
    const nextNodes = nodes.map((node) => {
      const previous = previousById.get(node.id);
      if (!previous) {
        hasChanges = true;
        return node;
      }
      // 拖动过程中 React Flow 已在内部逐帧更新 position；此时父组件的同步状态可能仍是上一帧，
      // 直接替换节点对象会重置拖动节点的测量信息和 DOM 层，背景板拖动时会表现为整张画布闪烁。
      if (previous.dragging) return previous;
      const isLinkedMoving = linkedMovingNodeIds.has(node.id);
      const metadataUnchanged =
        previous.data === node.data
        && previous.selected === node.selected
        && previous.hidden === node.hidden
        && previous.zIndex === node.zIndex
        && previous.style?.width === node.style?.width
        && previous.style?.height === node.style?.height;
      if (isLinkedMoving) {
        if (metadataUnchanged) return previous;
        hasChanges = true;
        return {
          ...node,
          position: previous.position,
          ...(previous.measured && !node.measured ? { measured: previous.measured } : {}),
        };
      }
      if (
        metadataUnchanged
        && previous.position.x === node.position.x
        && previous.position.y === node.position.y
      ) {
        return previous;
      }
      hasChanges = true;
      return previous.measured && !node.measured ? { ...node, measured: previous.measured } : node;
    });
    if (!hasChanges) return;
    setNodes(nextNodes);
  }, [getNodes, nodes, setNodes]);

  useEffect(() => {
    if (areEdgesEquivalent(getEdges(), edges)) return;
    setEdges(edges);
  }, [edges, getEdges, setEdges]);

  return null;
}

function readPositiveDimension(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}
