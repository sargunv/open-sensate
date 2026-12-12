import "./styles/app.css";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { SensateProvider } from "./lib/sensate";
import { router } from "./router";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Missing #root element.");

createRoot(rootEl).render(
  <StrictMode>
    <SensateProvider>
      <RouterProvider router={router} />
    </SensateProvider>
  </StrictMode>,
);
