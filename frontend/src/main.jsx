import { Component } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Admin from "./Admin";
import "./styles.css";

class AppErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return <main className="loading-screen"><div className="loading-mark">!</div><p>The practice room ran into an error.</p><small>{this.state.error.message}</small><button className="button secondary" onClick={() => window.location.reload()}>Reload practice room</button></main>;
    }
    return this.props.children;
  }
}

const Page = window.location.pathname.replace(/\/+$/, "") === "/admin" ? Admin : App;

createRoot(document.getElementById("root")).render(<AppErrorBoundary><Page /></AppErrorBoundary>);
