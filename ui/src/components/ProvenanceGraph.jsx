import React, { useCallback, useEffect } from "react";
import ReactFlow, { Background, Controls, MiniMap, ReactFlowProvider, getNodesBounds, getViewportForBounds, useNodesInitialized, useReactFlow, useStore } from "reactflow";

const FIT_VIEW = { padding: 0.15, minZoom: 0.8, maxZoom: 1 };

function ResponsiveFit() {
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const { getNodes, setViewport } = useReactFlow();
  const initialized = useNodesInitialized();
  const resetView = useCallback(() => {
    if (!width || !height || !initialized) return;
    const bounds = getNodesBounds(getNodes());
    const viewport = getViewportForBounds(bounds, width, height, FIT_VIEW.minZoom, FIT_VIEW.maxZoom, FIT_VIEW.padding);
    // Keep upstream nodes visible when the readable overview cannot fit every lot.
    viewport.x = Math.max(viewport.x, 24 - bounds.x * viewport.zoom);
    viewport.y = Math.max(viewport.y, 28 - bounds.y * viewport.zoom);
    setViewport(viewport);
  }, [width, height, initialized, getNodes, setViewport]);
  useEffect(resetView, [resetView]);
  return <Controls fitViewOptions={FIT_VIEW} onFitView={resetView} />;
}

/**
 * Presentational provenance-DAG view. Nodes/edges are generated from on-chain
 * lot data by buildGraph() and recoloured by lot status (active/quarantined/recalled).
 */
export default function ProvenanceGraph({ nodes, edges }) {
  return (
    <ReactFlowProvider>
      <div className="provenance-view">
        <div className="graph-tools">
          <ResponsiveFit />
          <span className="sub">Drag to pan · +/− to zoom</span>
        </div>
        <div className="provenance-canvas">
          <ReactFlow
            nodes={nodes.map((node) => ({
              ...node,
              style: { ...node.style, color: node.style?.background === "#b5781f" ? "#0f1420" : "white" },
            }))}
            edges={edges}
            minZoom={FIT_VIEW.minZoom}
            fitView
            fitViewOptions={FIT_VIEW}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="var(--line)" gap={24} />
            <MiniMap
              pannable
              zoomable
              nodeColor={(n) => n.style?.background}
              maskColor="rgba(15,20,32,.7)"
              style={{ background: "var(--panel)", width: 120, height: 80 }}
            />
          </ReactFlow>
        </div>
      </div>
    </ReactFlowProvider>
  );
}
