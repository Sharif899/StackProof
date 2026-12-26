"use strict";

// StackProof console. Demo mode keeps a real working dataset in the browser
// so the GitHub Pages copy is fully explorable with no server. Connect mode
// talks to a live StackProof API with a bearer token you paste yourself.

const state = {
  mode: "demo",
  apiBase: "",
  token: "",
  selectedProjectId: null,
  statusFilter: "all",
  search: "",
  users: [],
  projects: [],
  tasks: [],
  comments: [],
  audit: [],
};

const $ = (id) => document.getElementById(id);

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  window.setTimeout(() => el.classList.remove("show"), 2600);
}

async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function recordAudit(action, detail) {
  const prevHash = state.audit.length
    ? state.audit[state.audit.length - 1].hash
    : "0".repeat(64);
  const createdAt = new Date().toISOString();
  const hash = await sha256([prevHash, action, detail, createdAt].join("\n"));
  state.audit.push({ id: uid(), action, detail, prevHash, hash, createdAt });
  renderAudit();
}

function seedDemo() {
  state.users = [
    { id: "u1", displayName: "Ada Owner", role: "owner" },
    { id: "u2", displayName: "Ben Admin", role: "admin" },
    { id: "u3", displayName: "Mia Member", role: "member" },
    { id: "u4", displayName: "Vic Viewer", role: "viewer" },
  ];
  state.projects = [
    { id: "p1", name: "Launch Website", description: "Public site rebuild with measured performance budgets", status: "active" },
    { id: "p2", name: "Billing Service", description: "Invoices, receipts and reconciliation jobs", status: "active" },
    { id: "p3", name: "Mobile Companion", description: "Offline first companion app for field teams", status: "active" },
  ];
  state.tasks = [
    { id: "t1", projectId: "p1", title: "Design the landing hero", status: "done", priority: "high", dueDate: "2026-12-20", assignee: "Mia Member" },
    { id: "t2", projectId: "p1", title: "Wire the contact form", status: "doing", priority: "normal", dueDate: "2027-01-05", assignee: "Mia Member" },
    { id: "t3", projectId: "p1", title: "Audit accessibility", status: "review", priority: "high", dueDate: "2027-01-08", assignee: "Ben Admin" },
    { id: "t4", projectId: "p1", title: "Write launch notes", status: "todo", priority: "low", dueDate: null, assignee: "Ada Owner" },
    { id: "t5", projectId: "p2", title: "Model invoice states", status: "done", priority: "urgent", dueDate: "2026-12-18", assignee: "Ben Admin" },
    { id: "t6", projectId: "p2", title: "Add idempotent payments", status: "doing", priority: "urgent", dueDate: "2027-01-03", assignee: "Mia Member" },
    { id: "t7", projectId: "p2", title: "Reconcile nightly totals", status: "todo", priority: "normal", dueDate: "2027-01-12", assignee: "Ben Admin" },
    { id: "t8", projectId: "p3", title: "Prototype offline sync", status: "review", priority: "high", dueDate: "2027-01-09", assignee: "Mia Member" },
    { id: "t9", projectId: "p3", title: "Measure cold start time", status: "todo", priority: "normal", dueDate: null, assignee: "Mia Member" },
  ];
  state.comments = [
    { id: "c1", taskId: "t2", body: "Form validation matches the API rules now." },
    { id: "c2", taskId: "t6", body: "Retry safety is covered by the idempotency tests." },
  ];
  state.selectedProjectId = "p1";
  state.audit = [];
  void recordAudit("workspace.seeded", "3 projects 9 tasks");
  renderAll();
  toast("Demo workspace loaded");
}

function projectTasks(projectId) {
  return state.tasks.filter((task) => task.projectId === projectId);
}

function completion(projectId) {
  const tasks = projectTasks(projectId);
  if (!tasks.length) return 0;
  const done = tasks.filter((task) => task.status === "done").length;
  return Math.round((done / tasks.length) * 100);
}

function matchesSearch(text) {
  if (!state.search) return true;
  return text.toLowerCase().includes(state.search.toLowerCase());
}

function renderStats() {
  const done = state.tasks.filter((task) => task.status === "done").length;
  const overdue = state.tasks.filter(
    (task) => task.dueDate && task.dueDate < today() && task.status !== "done",
  ).length;
  $("statProjects").textContent = String(
    state.projects.filter((project) => project.status === "active").length,
  );
  $("statTasks").textContent = String(state.tasks.length);
  $("statDone").textContent = state.tasks.length
    ? `${Math.round((done / state.tasks.length) * 100)}%`
    : "0%";
  $("statOverdue").textContent = String(overdue);
  $("statUsers").textContent = String(state.users.length);
  $("statComments").textContent = String(state.comments.length);
  const rows = [
    ["Routes in the API catalogue", "38"],
    ["Roles enforced", "owner admin member viewer"],
    ["Session tokens stored", "hash only"],
    ["Tenant isolation", "every query scoped"],
    ["Audit entries this session", String(state.audit.length)],
    ["Console theme", "light only"],
  ];
  $("proofBody").innerHTML = rows
    .map(([label, value]) => `<tr><td>${label}</td><td>${value}</td></tr>`)
    .join("");
}

function renderProjects() {
  const list = $("projectList");
  const visible = state.projects.filter(
    (project) => matchesSearch(project.name) || matchesSearch(project.description),
  );
  if (!visible.length) {
    list.innerHTML = `<p class="empty">No projects match. Load the demo workspace or create one.</p>`;
    return;
  }
  list.innerHTML = "";
  for (const project of visible) {
    const tasks = projectTasks(project.id);
    const button = document.createElement("button");
    button.type = "button";
    button.className =
      "projectItem" + (project.id === state.selectedProjectId ? " selected" : "");
    button.innerHTML = `
      <strong></strong><p></p>
      <div class="progress"><div style="width:${completion(project.id)}%"></div></div>
      <p>${tasks.length} tasks, ${completion(project.id)} percent done</p>`;
    button.querySelector("strong").textContent = project.name;
    button.querySelector("p").textContent = project.description;
    button.addEventListener("click", () => {
      state.selectedProjectId = project.id;
      renderAll();
    });
    list.appendChild(button);
  }
}

const NEXT_STATUS = { todo: "doing", doing: "review", review: "done", done: "todo" };

function renderTasks() {
  const project = state.projects.find((item) => item.id === state.selectedProjectId);
  $("taskHeading").textContent = project ? `Tasks in ${project.name}` : "Tasks";
  const list = $("taskList");
  let visible = state.tasks.filter(
    (task) => !project || task.projectId === project.id,
  );
  if (state.statusFilter !== "all") {
    visible = visible.filter((task) => task.status === state.statusFilter);
  }
  visible = visible.filter((task) => matchesSearch(task.title));
  if (!visible.length) {
    list.innerHTML = `<p class="empty">No tasks here yet.</p>`;
    return;
  }
  list.innerHTML = "";
  for (const task of visible) {
    const overdue = task.dueDate && task.dueDate < today() && task.status !== "done";
    const item = document.createElement("article");
    item.className = "taskItem";
    item.innerHTML = `
      <strong></strong>
      <div class="taskMeta">
        <span class="pill ${task.status}">${task.status}</span>
        <span class="pill ${task.priority}">${task.priority}</span>
        <span class="pill">${task.assignee || "unassigned"}</span>
        ${task.dueDate ? `<span class="pill ${overdue ? "overdue" : ""}">due ${task.dueDate}</span>` : ""}
      </div>
      <div class="taskActions">
        <button class="button small" type="button">Move to ${NEXT_STATUS[task.status]}</button>
        <button class="button small ghost" type="button">Add comment</button>
      </div>`;
    item.querySelector("strong").textContent = task.title;
    const [moveButton, commentButton] = item.querySelectorAll("button");
    moveButton.addEventListener("click", () => void moveTask(task));
    commentButton.addEventListener("click", () => void addComment(task));
    list.appendChild(item);
  }
}

async function moveTask(task) {
  const from = task.status;
  task.status = NEXT_STATUS[task.status];
  await recordAudit("task.updated", `${task.title} ${from} to ${task.status}`);
  renderAll();
  toast(`Task moved to ${task.status}`);
}

async function addComment(task) {
  const body = await openForm("Add comment", "Comment", "Write a short note", "", "");
  if (!body) return;
  state.comments.push({ id: uid(), taskId: task.id, body: body.first });
  await recordAudit("comment.created", task.title);
  renderAll();
  toast("Comment added");
}

function renderAudit() {
  const list = $("auditList");
  if (!state.audit.length) {
    list.innerHTML = `<p class="empty">No audit entries yet. Load the demo workspace.</p>`;
    return;
  }
  list.innerHTML = "";
  for (const entry of [...state.audit].reverse().slice(0, 8)) {
    const item = document.createElement("article");
    item.className = "auditItem";
    item.innerHTML = `<strong></strong><br><code></code>`;
    item.querySelector("strong").textContent = `${entry.action} ${entry.detail}`;
    item.querySelector("code").textContent = `hash ${entry.hash.slice(0, 24)} prev ${entry.prevHash.slice(0, 12)}`;
    list.appendChild(item);
  }
}

function renderAll() {
  renderStats();
  renderProjects();
  renderTasks();
  renderAudit();
}

let formResolver = null;

function openForm(title, label, placeholder, secondLabel, secondPlaceholder) {
  $("formTitle").textContent = title;
  $("formLabel").textContent = label;
  $("formInput").placeholder = placeholder;
  $("formInput").value = "";
  $("formSecondLabel").textContent = secondLabel || "Detail";
  $("formSecondInput").placeholder = secondPlaceholder || "";
  $("formSecondInput").value = "";
  $("formSecondInput").closest("label").style.display = secondLabel ? "" : "none";
  const dialog = $("formDialog");
  dialog.showModal();
  return new Promise((resolve) => {
    formResolver = resolve;
  });
}

$("formElement").addEventListener("submit", (event) => {
  const action = event.submitter ? event.submitter.value : "cancel";
  if (formResolver) {
    formResolver(
      action === "save"
        ? { first: $("formInput").value.trim(), second: $("formSecondInput").value.trim() }
        : null,
    );
    formResolver = null;
  }
});

$("seedButton").addEventListener("click", seedDemo);

$("newProjectButton").addEventListener("click", async () => {
  const result = await openForm(
    "New project", "Project name", "Launch Website",
    "Description", "What this project delivers",
  );
  if (!result || !result.first) return;
  const project = {
    id: uid(), name: result.first,
    description: result.second || "No description yet", status: "active",
  };
  state.projects.push(project);
  state.selectedProjectId = project.id;
  await recordAudit("project.created", project.name);
  renderAll();
  toast("Project created");
});

$("newTaskButton").addEventListener("click", async () => {
  if (!state.selectedProjectId) {
    toast("Load the demo workspace first");
    return;
  }
  const result = await openForm(
    "New task", "Task title", "Ship the first slice",
    "Priority", "low normal high or urgent",
  );
  if (!result || !result.first) return;
  const priority = ["low", "normal", "high", "urgent"].includes(result.second)
    ? result.second
    : "normal";
  state.tasks.push({
    id: uid(), projectId: state.selectedProjectId, title: result.first,
    status: "todo", priority, dueDate: null, assignee: "Ada Owner",
  });
  await recordAudit("task.created", result.first);
  renderAll();
  toast("Task created");
});

$("searchInput").addEventListener("input", (event) => {
  state.search = event.target.value.trim();
  renderProjects();
  renderTasks();
});

document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll(".chip").forEach((item) => item.classList.remove("active"));
    chip.classList.add("active");
    state.statusFilter = chip.dataset.status;
    renderTasks();
  });
});

const CATALOGUE_LINES = [
  "GET    /api/health",
  "GET    /api/catalogue",
  "POST   /api/auth/register",
  "POST   /api/auth/login",
  "GET    /api/auth/me",
  "GET    /api/projects",
  "POST   /api/projects",
  "GET    /api/tasks",
  "POST   /api/projects/{id}/tasks",
  "PATCH  /api/tasks/{id}",
  "POST   /api/tasks/bulk-status",
  "GET    /api/tasks/{id}/comments",
  "POST   /api/tasks/{id}/comments",
  "GET    /api/stats",
  "GET    /api/search",
  "GET    /api/audit",
  "GET    /api/audit/verify",
  "GET    /api/metrics",
  "",
  "Full catalogue: run the API and open /api/catalogue",
];

$("catalogueButton").addEventListener("click", async () => {
  const card = $("catalogueCard");
  card.classList.remove("hidden");
  if (state.mode === "live" && state.apiBase) {
    try {
      const response = await fetch(`${state.apiBase}/api/catalogue`);
      const data = await response.json();
      $("catalogueText").textContent = JSON.stringify(data, null, 2);
      return;
    } catch {
      toast("Live catalogue fetch failed, showing the summary");
    }
  }
  $("catalogueText").textContent = CATALOGUE_LINES.join("\n");
  card.scrollIntoView({ behavior: "smooth" });
});

$("closeCatalogue").addEventListener("click", () => {
  $("catalogueCard").classList.add("hidden");
});

$("connectButton").addEventListener("click", async () => {
  const result = await openForm(
    "Connect API", "API base URL", "http://127.0.0.1:4173",
    "Bearer token", "Paste a token from login",
  );
  if (!result || !result.first) return;
  state.apiBase = result.first.replace(/\/$/, "");
  state.token = result.second;
  try {
    const response = await fetch(`${state.apiBase}/api/health`);
    const data = await response.json();
    if (!data.ok) throw new Error("health check failed");
    state.mode = "live";
    $("modeBadge").textContent = "Live API connected";
    toast(`Connected, ${data.routes} routes live`);
    if (state.token) await loadLive();
  } catch {
    state.mode = "demo";
    $("modeBadge").textContent = "Demo mode";
    toast("Could not reach that API, staying in demo mode");
  }
});

async function apiGet(path) {
  const response = await fetch(`${state.apiBase}${path}`, {
    headers: { authorization: `Bearer ${state.token}` },
  });
  if (!response.ok) throw new Error(`request failed ${response.status}`);
  return response.json();
}

async function loadLive() {
  const [projects, tasks, stats] = await Promise.all([
    apiGet("/api/projects?pageSize=50"),
    apiGet("/api/tasks?pageSize=100"),
    apiGet("/api/stats"),
  ]);
  state.projects = projects.items;
  state.tasks = tasks.items.map((task) => ({ ...task, assignee: task.assigneeId || "unassigned" }));
  state.users = Array.from({ length: stats.stats.users }, (_, index) => ({ id: String(index) }));
  state.comments = Array.from({ length: stats.stats.comments }, (_, index) => ({ id: String(index) }));
  state.selectedProjectId = state.projects.length ? state.projects[0].id : null;
  renderAll();
  toast("Live workspace loaded");
}

seedDemo();
