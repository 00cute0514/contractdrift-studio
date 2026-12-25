import React from "react";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  public state: State = { hasError: false, message: "" };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || "Unexpected runtime error" };
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            background: "#090c12",
            color: "#eef2f9",
            fontFamily: "system-ui, sans-serif",
          }}
        >
          <div
            style={{
              maxWidth: 480,
              width: "100%",
              padding: 24,
              borderRadius: 12,
              background: "#101520",
              border: "1px solid #2d3c59",
            }}
          >
            <h1 style={{ margin: "0 0 8px", fontSize: 18 }}>
              ContractDrift Studio recovered from an error
            </h1>
            <p style={{ margin: "0 0 16px", fontSize: 13, color: "#9aa7bd" }}>
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                border: "none",
                background: "#ff9900",
                color: "#090c12",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Reload Workbench
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
