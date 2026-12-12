import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

import { AppShell } from "./components/AppShell";
import { CreateRoute } from "./routes/CreateRoute";
import { DeviceRoute } from "./routes/DeviceRoute";
import { ListenRoute } from "./routes/ListenRoute";

const rootRoute = createRootRoute({ component: AppShell });

export interface ListenSearch {
  item?: string;
}

const listenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: ListenRoute,
  validateSearch: (search: Record<string, unknown>): ListenSearch =>
    typeof search["item"] === "string" ? { item: search["item"] } : {},
});

const createTrackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/create",
  component: CreateRoute,
});

const deviceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/device",
  component: DeviceRoute,
});

const routeTree = rootRoute.addChildren([
  listenRoute,
  createTrackRoute,
  deviceRoute,
]);

export const router = createRouter({
  routeTree,
  history: createHashHistory(),
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
