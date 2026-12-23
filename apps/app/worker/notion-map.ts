import { AREAS, isOneOf, LEVELS, PRIORITIES, recordOf } from "./items";

export interface Fields {
  title: string;
  notes: string;
  area: (typeof AREAS)[number];
  priority: (typeof PRIORITIES)[number];
  level: (typeof LEVELS)[number];
  done: boolean;
}
/** The fields one side was last seen with. A field without a column, or with a value we don't know, is missing. */
export type Seen = Partial<Fields>;
export interface Link {
  item_was: Seen;
  page_was: Seen;
}
type Field = keyof Fields;
type Choice = "area" | "priority" | "level";
interface Option {
  name: string;
  value: string | undefined;
}
interface Column {
  name: string;
  type: string;
  options: Option[];
}
export type Columns = Partial<Record<Field, Column>> & { title: Column };

export const BLANK: Fields = {
  title: "",
  notes: "",
  area: "do",
  priority: "open",
  level: "",
  done: false,
};
const FIELDS = [
  "title",
  "notes",
  "area",
  "priority",
  "level",
  "done",
] as const satisfies readonly Field[];
const MAX_TEXT = 2000;

const WORDS = {
  area: {
    do: ["do", "todo", "task", "tasks", "action"],
    buy: ["buy", "tobuy", "shopping", "groceries"],
    routine: ["routine", "routines", "habit", "habits"],
    dont: ["dont", "avoid", "nottodo"],
    idea: ["idea", "ideas"],
    journal: ["journal", "journals", "diary", "reflection"],
  },
  priority: {
    high: ["high", "urgent", "critical"],
    medium: ["medium", "normal"],
    low: ["low"],
  },
  level: {
    easy: ["easy", "small"],
    normal: ["normal", "medium"],
    hard: ["hard", "large", "big"],
  },
} as const;
const NAMES: Record<Choice, Record<string, string>> = {
  area: {
    do: "Do",
    buy: "Buy",
    routine: "Routine",
    dont: "Don't",
    idea: "Idea",
    journal: "Journal",
  },
  priority: { high: "High", medium: "Medium", low: "Low" },
  level: { easy: "Easy", normal: "Normal", hard: "Hard" },
};
const FINISHED = new Set([
  "done",
  "complete",
  "completed",
  "finished",
  "cancelled",
  "canceled",
  "archived",
]);
const STARTS = new Set(["open", "todo", "notstarted"]);
const NOTES = ["notes", "note", "description", "details", "text"];

const wordOf = (text: string) =>
  text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");

const listOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(recordOf) : [];

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

export const plainText = (value: unknown) =>
  listOf(value)
    .map((part) => textOf(part.plain_text))
    .join("")
    .trim();

function choiceOf(field: Choice, name: string): string | undefined {
  const word = wordOf(name);
  return Object.entries<readonly string[]>(WORDS[field]).find(([, words]) =>
    words.includes(word)
  )?.[0];
}

function optionNames({ type, config }: { type: string; config: unknown }) {
  return type === "select" || type === "status"
    ? listOf(recordOf(config).options).map((option) => ({
        id: textOf(option.id),
        name: textOf(option.name),
      }))
    : [];
}

function doneOptions(type: string, config: unknown): Option[] {
  const complete = listOf(recordOf(config).groups).find(
    (group) => wordOf(textOf(group.name)) === "complete"
  );
  const ids: unknown[] = Array.isArray(complete?.option_ids)
    ? complete.option_ids
    : [];
  return optionNames({ type, config }).map(({ id, name }) => ({
    name,
    value: ids.includes(id) || FINISHED.has(wordOf(name)) ? "done" : "open",
  }));
}

/** Finds which column holds which field, by the values a column can take. Returns `null` without a title column. */
export function columnsOf(properties: unknown): Columns | null {
  const all = Object.entries(recordOf(properties)).map(([name, value]) => {
    const property = recordOf(value);
    const type = textOf(property.type);
    return { name, type, config: property[type] };
  });
  const title = all.find(({ type }) => type === "title");
  if (!title) {
    return null;
  }
  const taken = new Set<string>();
  const pick = (field: Choice): Column | undefined => {
    const [best] = all
      .filter(({ name }) => !taken.has(name))
      .map((column) => {
        const options = optionNames(column).map(({ name }) => ({
          name,
          value: choiceOf(field, name),
        }));
        const known = new Set(options.map(({ value }) => value));
        known.delete(undefined);
        return { name: column.name, type: column.type, options, known };
      })
      .filter(({ known }) => known.size >= 2)
      .toSorted((a, b) => b.known.size - a.known.size);
    if (best) {
      taken.add(best.name);
    }
    return best && { name: best.name, type: best.type, options: best.options };
  };
  const area = pick("area");
  const priority = pick("priority");
  const level = pick("level");
  const [done] = all
    .filter(({ name }) => !taken.has(name))
    .map(({ name, type, config }) => ({
      name,
      type,
      options:
        type === "checkbox" && FINISHED.has(wordOf(name))
          ? [{ name, value: "done" }]
          : doneOptions(type, config),
    }))
    .filter(({ options }) => options.some(({ value }) => value === "done"))
    .toSorted(
      (a, b) => Number(b.type === "status") - Number(a.type === "status")
    );
  const [notes] = all
    .filter(
      ({ name, type }) => type === "rich_text" && NOTES.includes(wordOf(name))
    )
    .toSorted(
      (a, b) => NOTES.indexOf(wordOf(a.name)) - NOTES.indexOf(wordOf(b.name))
    );
  return {
    title: { name: title.name, type: "title", options: [] },
    ...(notes && {
      notes: { name: notes.name, type: notes.type, options: [] },
    }),
    ...(area && { area }),
    ...(priority && { priority }),
    ...(level && { level }),
    ...(done && { done }),
  };
}

function choose<T extends string>(
  values: readonly T[],
  column: Column | undefined,
  property: Record<string, unknown>,
  blank: T | undefined
): T | undefined {
  if (!column) {
    return undefined;
  }
  const picked = property[column.type];
  if (picked === null || picked === undefined) {
    return blank;
  }
  const name = textOf(recordOf(picked).name);
  const value = column.options.find((option) => option.name === name)?.value;
  return values.find((one) => one === value);
}

function readDone(column: Column, property: Record<string, unknown>) {
  if (column.type === "checkbox") {
    return property.checkbox === true;
  }
  const name = textOf(recordOf(property[column.type]).name);
  return (
    column.options.find((option) => option.name === name)?.value === "done"
  );
}

/** Reads the fields of a Notion page. */
export function readPage(columns: Columns, properties: unknown): Seen {
  const all = recordOf(properties);
  const at = (column?: Column) => recordOf(column && all[column.name]);
  const { title, notes, area, priority, level, done } = columns;
  const seen: Record<Field, unknown> = {
    title: plainText(at(title).title).replaceAll(/\s*\n\s*/gu, " "),
    notes: notes && plainText(at(notes).rich_text),
    area: choose(AREAS, area, at(area), undefined),
    priority: choose(PRIORITIES, priority, at(priority), "open"),
    level: choose(LEVELS, level, at(level), ""),
    done: done && readDone(done, at(done)),
  };
  return Object.fromEntries(
    Object.entries(seen).filter(([, value]) => value !== undefined)
  );
}

/** Splits text into pieces Notion takes, without cutting a character in two. */
export function richText(text: string) {
  const parts: string[] = [];
  let part = "";
  for (const char of text) {
    if (part.length + char.length > MAX_TEXT) {
      parts.push(part);
      part = "";
    }
    part += char;
  }
  return [...parts, part]
    .filter(Boolean)
    .map((content) => ({ type: "text", text: { content } }));
}

function writeChoice(field: Choice, value: string, { type, options }: Column) {
  if (value === "" || value === "open") {
    return { [type]: null };
  }
  const known = options.find((option) => option.value === value)?.name;
  const name = known ?? (type === "select" ? NAMES[field][value] : undefined);
  return name === undefined ? undefined : { [type]: { name } };
}

function writeDone(done: boolean, { type, options }: Column) {
  if (type === "checkbox") {
    return { checkbox: done };
  }
  const wanted = options.filter(
    ({ value }) => value === (done ? "done" : "open")
  );
  const best =
    wanted.find(({ name }) =>
      done ? wordOf(name) === "done" : STARTS.has(wordOf(name))
    ) ?? wanted[0];
  return best && { [type]: { name: best.name } };
}

/** The Notion properties that set `fields`. Fields without a column are left out. */
export function writePage(columns: Columns, fields: Seen) {
  const { title, notes, area, priority, level, done } = columns;
  const out: Record<string, unknown> = {};
  if (fields.title !== undefined) {
    out[title.name] = { title: richText(fields.title) };
  }
  if (notes && fields.notes !== undefined) {
    out[notes.name] = { rich_text: richText(fields.notes) };
  }
  if (area && fields.area !== undefined) {
    out[area.name] = writeChoice("area", fields.area, area);
  }
  if (priority && fields.priority !== undefined) {
    out[priority.name] = writeChoice("priority", fields.priority, priority);
  }
  if (level && fields.level !== undefined) {
    out[level.name] = writeChoice("level", fields.level, level);
  }
  if (done && fields.done !== undefined) {
    out[done.name] = writeDone(fields.done, done);
  }
  return Object.fromEntries(
    Object.entries(out).filter(([, value]) => value !== undefined)
  );
}

const put = <F extends Field>(to: Seen, field: F, value: Fields[F]) => {
  to[field] = value;
};

/**
 * Compares an item with its page, field by field, against what each was last seen with. A field that changed on one
 * side goes to the other. One that changed on both, to different values, is in `both` and nobody writes it.
 */
export function compare(
  columns: Columns,
  item: Fields,
  page: Seen,
  link?: Link
) {
  const toApp: Seen = {};
  const toPage: Seen = {};
  const same: Field[] = [];
  const both: Field[] = [];
  for (const field of FIELDS) {
    if (!columns[field]) {
      continue;
    }
    const itemWas = link?.item_was[field];
    const hasItemChanged = item[field] !== (itemWas ?? BLANK[field]);
    if (page[field] === undefined) {
      const isKnownOdd =
        itemWas !== undefined && link?.page_was[field] === undefined;
      if (isKnownOdd && hasItemChanged) {
        put(toPage, field, item[field]);
      }
      continue;
    }
    const hasPageChanged =
      page[field] !== (link?.page_was[field] ?? BLANK[field]);
    if (item[field] === page[field]) {
      same.push(field);
    } else if (hasItemChanged && hasPageChanged) {
      both.push(field);
    } else if (hasPageChanged) {
      put(toApp, field, page[field]);
    } else if (hasItemChanged) {
      put(toPage, field, item[field]);
    }
  }
  return { both, same, toApp, toPage };
}

/** The link after `settled` fields became equal on both sides. Every other field keeps what it was. */
export function relink(
  link: Link | undefined,
  item: Fields,
  page: Seen,
  settled: readonly string[]
): Link {
  const only = (from: Seen) =>
    Object.fromEntries(
      Object.entries(from).filter(([field]) => settled.includes(field))
    );
  return {
    item_was: { ...link?.item_was, ...only(item) },
    page_was: { ...link?.page_was, ...only(page) },
  };
}

/** Which mapped fields of an item changed since it was last sent. */
export const changedSince = (columns: Columns, item: Fields, was: Seen) =>
  FIELDS.filter(
    (field) =>
      columns[field] !== undefined &&
      item[field] !== (was[field] ?? BLANK[field])
  );

const select = (names: Record<string, string>) => ({
  select: { options: Object.values(names).map((name) => ({ name })) },
});

/** The columns of a database this app makes. */
export const NEW_DATABASE = {
  Name: { title: {} },
  Type: select(NAMES.area),
  Status: select({ open: "Open", done: "Done" }),
  Priority: select(NAMES.priority),
  Level: select(NAMES.level),
  Notes: { rich_text: {} },
};

/** Reads the fields a link was stored with. */
export function storedSeen(text: string): Seen {
  const value: unknown = JSON.parse(text);
  const { title, notes, area, priority, level, done } = recordOf(value);
  return {
    ...(typeof title === "string" && { title }),
    ...(typeof notes === "string" && { notes }),
    ...(isOneOf(AREAS, area) && { area }),
    ...(isOneOf(PRIORITIES, priority) && { priority }),
    ...(isOneOf(LEVELS, level) && { level }),
    ...(typeof done === "boolean" && { done }),
  };
}
