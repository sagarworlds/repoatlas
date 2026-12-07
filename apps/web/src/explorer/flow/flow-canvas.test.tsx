import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CallflowResponse } from "../../api/types.ts";

const flowState = vi.hoisted(() => ({
  setPalette: vi.fn(),
  mountResolve: undefined as ((h: unknown) => void) | undefined,
  deferred: false,
}));

// The adapter would load Cytoscape (needs a canvas), so replace it with a fake.
vi.mock("./cy-flow-adapter.ts", () => ({
  mountFlowGraph: vi.fn(() => {
    const handle = { setElements() {}, setPalette: flowState.setPalette, fit() {}, destroy() {} };
    if (flowState.deferred) {
      return new Promise((resolve) => {
        flowState.mountResolve = () => resolve(handle);
      });
    }
    return Promise.resolve(handle);
  }),
}));

import { FlowCanvas } from "./flow-canvas.tsx";

describe("FlowCanvas", () => {
  it("positions the Cytoscape container with an inline style so injected CSS cannot collapse it", () => {
    const data = { focus: "a", nodes: [], edges: [] } as unknown as CallflowResponse;
    render(<FlowCanvas data={data} onNodeClick={() => {}} onEdgeClick={() => {}} />);
    const el = screen.getByTestId("flow-canvas");
    expect(el.style.position).toBe("absolute");
    expect(el.style.inset).toBe("0px");
  });

  it("applies the latest palette after Cytoscape finishes mounting", async () => {
    flowState.setPalette.mockClear();
    flowState.deferred = true;
    const data = { focus: "a", nodes: [], edges: [] } as unknown as CallflowResponse;
    render(<FlowCanvas data={data} onNodeClick={() => {}} onEdgeClick={() => {}} />);
    flowState.mountResolve?.(undefined);
    await waitFor(() => expect(flowState.setPalette).toHaveBeenCalledTimes(1));
    flowState.deferred = false;
  });
});
