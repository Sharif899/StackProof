// A small explicit router. Patterns are declared once, compiled once, and
// the same declarations feed the OpenAPI style catalogue, so docs and code
// cannot drift apart quietly.

import type { RouteDefinition } from "./types.ts";

interface CompiledRoute {
  definition: RouteDefinition;
  regex: RegExp;
  paramNames: string[];
}

export interface RouteMatch {
  definition: RouteDefinition;
  params: Record<string, string>;
}

export class Router {
  routes: CompiledRoute[] = [];

  add(definition: RouteDefinition): void {
    const paramNames: string[] = [];
    const parts = definition.pattern.split("/").filter((part) => part.length > 0);
    const regexParts = parts.map((part) => {
      if (part.startsWith(":")) {
        paramNames.push(part.slice(1));
        return "([^/]+)";
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    });
    const regex = new RegExp(`^/${regexParts.join("/")}/?$`);
    this.routes.push({ definition, regex, paramNames });
  }

  addAll(definitions: RouteDefinition[]): void {
    for (const definition of definitions) this.add(definition);
  }

  match(method: string, path: string): RouteMatch | null {
    for (const route of this.routes) {
      if (route.definition.method !== method) continue;
      const found = route.regex.exec(path);
      if (!found) continue;
      const params: Record<string, string> = {};
      route.paramNames.forEach((name, index) => {
        params[name] = decodeURIComponent(found[index + 1] ?? "");
      });
      return { definition: route.definition, params };
    }
    return null;
  }

  allowedMethods(path: string): string[] {
    const methods: string[] = [];
    for (const route of this.routes) {
      if (route.regex.test(path) && !methods.includes(route.definition.method)) {
        methods.push(route.definition.method);
      }
    }
    return methods;
  }

  catalogue(): RouteDefinition[] {
    return this.routes.map((route) => route.definition);
  }
}
