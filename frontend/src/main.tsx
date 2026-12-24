import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, HashRouter } from "react-router-dom";
import App from "./App";
import "./index.css";

async function start() {
  // VITE_DEMO is replaced at build time, so the normal build has no demo code.
  let banner = null;
  if (import.meta.env.VITE_DEMO) {
    (await import("./demo/mock")).installDemo();
    const { DemoBanner } = await import("./demo/Banner");
    banner = <DemoBanner />;
  }
  // The demo is static files in a subfolder, where only hash links always work.
  const Router = import.meta.env.VITE_DEMO ? HashRouter : BrowserRouter;
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <Router>
        {banner}
        <App />
      </Router>
    </React.StrictMode>
  );
}

start();
