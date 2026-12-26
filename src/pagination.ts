// Pagination, filtering and sorting with strict whitelists. Sort columns and
// filter columns can never come from raw client input, which closes the
// classic order by injection hole before it opens.

import { badRequest } from "./errors.ts";
import type { PageQuery, PageResult } from "./types.ts";
import { sanitizeSearch } from "./validation.ts";

export interface ListSpec {
  sortable: Record<string, string>;
  filterable: Record<string, string>;
  searchable: string[];
  defaultSort: string;
}

function readPositiveInt(raw: string | null, fallback: number, max: number): number {
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw badRequest("Page values must be positive whole numbers");
  }
  return Math.min(value, max);
}

export function parsePageQuery(query: URLSearchParams, spec: ListSpec): PageQuery {
  const page = readPositiveInt(query.get("page"), 1, 100000);
  const pageSize = readPositiveInt(query.get("pageSize"), 20, 100);
  const sort = query.get("sort") ?? spec.defaultSort;
  if (!(sort in spec.sortable)) {
    throw badRequest(`Sort must be one of ${Object.keys(spec.sortable).join(", ")}`);
  }
  const orderRaw = (query.get("order") ?? "desc").toLowerCase();
  if (orderRaw !== "asc" && orderRaw !== "desc") {
    throw badRequest("Order must be asc or desc");
  }
  const filters: Record<string, string> = {};
  for (const name of Object.keys(spec.filterable)) {
    const value = query.get(name);
    if (value !== null && value.trim() !== "") {
      filters[name] = value.trim().slice(0, 120);
    }
  }
  const search = sanitizeSearch(query.get("search") ?? "");
  return { page, pageSize, sort, order: orderRaw, search, filters };
}

export interface BuiltListQuery {
  whereSql: string;
  params: unknown[];
  orderSql: string;
  limit: number;
  offset: number;
}

export function buildListQuery(
  page: PageQuery,
  spec: ListSpec,
  baseWhere: string,
  baseParams: unknown[],
): BuiltListQuery {
  const clauses: string[] = [baseWhere];
  const params: unknown[] = [...baseParams];
  for (const [name, value] of Object.entries(page.filters)) {
    const column = spec.filterable[name];
    if (column) {
      clauses.push(`${column} = ?`);
      params.push(value);
    }
  }
  if (page.search.length > 0 && spec.searchable.length > 0) {
    const likes = spec.searchable.map((column) => `${column} LIKE ?`).join(" OR ");
    clauses.push(`(${likes})`);
    for (let index = 0; index < spec.searchable.length; index += 1) {
      params.push(`%${page.search}%`);
    }
  }
  const sortColumn = spec.sortable[page.sort] ?? spec.sortable[spec.defaultSort];
  const direction = page.order === "asc" ? "ASC" : "DESC";
  return {
    whereSql: clauses.join(" AND "),
    params,
    orderSql: `${sortColumn} ${direction}, id ASC`,
    limit: page.pageSize,
    offset: (page.page - 1) * page.pageSize,
  };
}

export function pageResult<T>(
  items: T[],
  total: number,
  page: PageQuery,
): PageResult<T> {
  return {
    items,
    page: page.page,
    pageSize: page.pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / page.pageSize),
  };
}
