import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
const App = lazy(() => import("./App"));
const Admin = lazy(() => import("./components/admin"));
const isAdmin = window.location.pathname.replace(/\/$/, "") === "/admin";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense fallback={<p role="status">Loading Osudh24…</p>}>
      {isAdmin ? <Admin /> : <App />}
    </Suspense>
  </React.StrictMode>,
);
