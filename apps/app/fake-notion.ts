import { recordOf } from "./worker/items";
import { columnsOf } from "./worker/notion-map";

interface FakePage {
  id: string;
  source: string;
  created_time: string;
  last_edited_time: string;
  in_trash: boolean;
  properties: Record<string, unknown>;
  text: string;
}
interface Source {
  id: string;
  title: string;
  properties: Record<string, unknown>;
}

const options = (...names: string[]) => ({
  options: names.map((name) => ({ id: name, name })),
});
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const words = (value: unknown) =>
  (Array.isArray(value) ? value : [])
    .map((part) => String(recordOf(recordOf(part).text).content))
    .join("");

const plain = (value: unknown) =>
  (Array.isArray(value) ? value : []).map((part) => ({
    plain_text: words([part]),
  }));

/** A small stand-in for Notion's API, for tests and `bun run dev`. It holds one workspace for each token. */
export class FakeNotion {
  readonly pages: FakePage[] = [];
  readonly calls: string[] = [];
  readonly sources: Source[] = [
    {
      id: uuid(1),
      title: "Inbox",
      properties: {
        Name: { type: "title", title: {} },
        Type: {
          type: "select",
          select: options(
            "🛒 Buy",
            "✅ Do",
            "🚫 Don't",
            "🔁 Routine",
            "💡 Idea",
            "📓 Journal"
          ),
        },
        Status: { type: "select", select: options("Open", "Doing", "Done") },
        Priority: { type: "select", select: options("High", "Medium", "Low") },
        Area: { type: "select", select: options("Home", "Work", "Health") },
        Notes: { type: "rich_text", rich_text: {} },
      },
    },
    {
      id: uuid(2),
      title: "Diary",
      properties: { Name: { type: "title", title: {} } },
    },
    {
      id: uuid(3),
      title: "Tasks",
      properties: {
        Task: { type: "title", title: {} },
        Status: {
          type: "status",
          status: {
            ...options("Todo", "Doing", "Shipped"),
            groups: [
              { name: "To-do", option_ids: ["Todo"] },
              { name: "In progress", option_ids: ["Doing"] },
              { name: "Complete", option_ids: ["Shipped"] },
            ],
          },
        },
      },
    },
  ];
  /** Answers the next calls whose line starts with `on`. `after` does the work first, as a lost answer would. */
  fault: {
    on: string;
    status: number;
    times: number;
    after?: boolean;
    wait?: number;
  } | null = null;
  private made = 10;

  add(
    source: number,
    name: string,
    values: Record<string, string> = {},
    text = ""
  ) {
    this.made += 1;
    const from = this.sources[source - 1];
    const properties = Object.fromEntries(
      Object.entries(values).map(([key, value]) => {
        const type = String(recordOf(from?.properties[key]).type);
        return [
          key,
          type === "rich_text"
            ? { type, rich_text: [{ text: { content: value } }] }
            : { type, [type]: { name: value } },
        ];
      })
    );
    const title = from && columnsOf(from.properties)?.title.name;
    const page: FakePage = {
      id: uuid(this.made),
      source: uuid(source),
      created_time: new Date(
        Date.UTC(2026, 10, 1) + this.made * 60_000
      ).toISOString(),
      last_edited_time: new Date(Date.UTC(2026, 10, 2)).toISOString(),
      in_trash: false,
      properties: {
        ...properties,
        [title ?? "Name"]: {
          type: "title",
          title: [{ text: { content: name } }],
        },
      },
      text,
    };
    this.pages.push(page);
    return page;
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const line = `${request.method} ${pathname.slice(4)}`;
    this.calls.push(line);
    const body = recordOf(await request.json().catch(() => ({})));
    if (
      request.headers.get("authorization") === "Bearer refused-token-000000"
    ) {
      return Response.json({}, { status: 401 });
    }
    const { fault } = this;
    const isHit =
      fault !== null && line.startsWith(fault.on) && fault.times > 0;
    if (isHit) {
      fault.times -= 1;
    }
    if (isHit && fault.after !== true) {
      return Response.json(
        {},
        {
          status: fault.status,
          headers:
            fault.wait === undefined
              ? {}
              : { "retry-after": String(fault.wait) },
        }
      );
    }
    const answer = this.answer(
      line,
      body,
      searchParams.getAll("filter_properties")
    );
    return isHit ? Response.json({}, { status: fault.status }) : answer;
  }

  private answer(
    line: string,
    body: Record<string, unknown>,
    wanted: string[]
  ) {
    const [method, path = ""] = line.split(" ");
    const [kind, id, part] = path.split("/");
    if (path === "users/me") {
      return Response.json({ object: "user" });
    }
    if (path === "search") {
      return Response.json({
        results: this.sources.map((source) => ({
          ...source,
          title: [{ plain_text: source.title }],
        })),
      });
    }
    if (path === "databases") {
      const properties = Object.fromEntries(
        Object.entries(
          recordOf(recordOf(body.initial_data_source).properties)
        ).map(([name, config]) => {
          const [type = ""] = Object.keys(recordOf(config));
          return [name, { type, ...recordOf(config) }];
        })
      );
      this.sources.push({
        id: uuid(this.sources.length + 1),
        title: "Life Dashboard",
        properties,
      });
      return Response.json({
        data_sources: [{ id: uuid(this.sources.length) }],
      });
    }
    if (kind === "data_sources") {
      const source = this.sources.find((one) => one.id === id);
      return source
        ? this.source(source, part, body, wanted)
        : Response.json({}, { status: 404 });
    }
    const page = this.pages.find((one) => one.id === id);
    if (method === "POST") {
      return this.create(body, wanted);
    }
    if (!page) {
      return Response.json({}, { status: 404 });
    }
    if (part === "markdown") {
      return Response.json({ markdown: page.text, truncated: false });
    }
    if (method === "PATCH") {
      this.write(page, recordOf(body.properties));
    }
    return Response.json(this.show(page, wanted));
  }

  private source(
    source: Source,
    part: string | undefined,
    body: Record<string, unknown>,
    wanted: string[]
  ) {
    if (part !== "query") {
      return Response.json(source);
    }
    const { equals } = recordOf(recordOf(body.filter).title);
    const title = columnsOf(source.properties)?.title.name ?? "";
    const all = this.pages.filter(
      (page) =>
        page.source === source.id &&
        !page.in_trash &&
        (equals === undefined ||
          words(recordOf(page.properties[title]).title) === equals)
    );
    const start = all.findIndex(({ id }) => id === body.start_cursor);
    const from = Math.max(start, 0);
    const size = Number(body.page_size);
    return Response.json({
      results: all
        .slice(from, from + size)
        .map((page) => this.show(page, wanted)),
      next_cursor: all[from + size]?.id ?? null,
    });
  }

  private create(body: Record<string, unknown>, wanted: string[]) {
    const source = this.sources.find(
      ({ id }) => id === recordOf(body.parent).data_source_id
    );
    const page = this.add(source ? this.sources.indexOf(source) + 1 : 1, "");
    const children: unknown[] = Array.isArray(body.children)
      ? body.children
      : [];
    page.text = words(recordOf(recordOf(children[0]).paragraph).rich_text);
    this.write(page, recordOf(body.properties));
    return Response.json(this.show(page, wanted));
  }

  private write(page: FakePage, properties: Record<string, unknown>) {
    const source = this.sources.find(({ id }) => id === page.source);
    for (const [name, value] of Object.entries(properties)) {
      const { type } = recordOf(source?.properties[name]);
      page.properties[name] = { ...recordOf(value), type };
    }
  }

  private show(page: FakePage, wanted: string[]) {
    const source = this.sources.find(({ id }) => id === page.source);
    const properties = Object.fromEntries(
      wanted.map((name) => {
        const type = String(recordOf(source?.properties[name]).type);
        const value = recordOf(page.properties[name])[type];
        return [
          name,
          {
            type,
            [type]:
              type === "title" || type === "rich_text"
                ? plain(value)
                : (value ?? null),
          },
        ];
      })
    );
    return { ...page, text: undefined, properties };
  }
}
