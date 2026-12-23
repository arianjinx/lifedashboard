type Sample = [title: string, area: string, priority: string, notes?: string];

const DEMO: Sample[] = [
  [
    "Return the library books",
    "do",
    "low",
    "Two are due on Friday. The third can be renewed online.",
  ],
  ["Rice, dish soap and a new lamp for the desk", "buy", "medium"],
  ["Water the plants on Monday", "routine", "open"],
  ["Check email before breakfast", "dont", "open"],
  ["A shelf label that shows what is running low", "idea", "open"],
  ["A map of every bench in the park", "idea", "open"],
  [
    "On being interrupted",
    "journal",
    "open",
    "Three people stopped you today, and you were short with the last one. They did not know they were the third.\n\nThe interruption was not yours to choose. The tone was. Tomorrow, put the pen down before you answer.",
  ],
  [
    "Do the hard thing before the first message arrives. After...",
    "journal",
    "open",
    "Do the hard thing before the first message arrives. After that, the day belongs to other people.",
  ],
];

const PASTED =
  "Call the insurance office about the claim from March, ask why the second letter names a different amount than the first one, and write down who answered. ";

const WORST: Sample[] = [
  [PASTED.repeat(4).slice(0, 500).trim(), "do", "high"],
  ["J", "do", "open", PASTED.repeat(3)],
  [
    "https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved",
    "do",
    "medium",
  ],
  [
    "Call Aleksandra Wiśniewska-Kowalczyk and Đặng Thị Ngọc Hân",
    "do",
    "medium",
  ],
  ["买咖啡滤纸，还有给妈妈的生日礼物，不要忘记拿收据", "buy", "low"],
  ["🦊 Fox plush, \u{1F469}\u{1F3FD}‍\u{1F4BB} sticker, 🧃", "buy", "open"],
  ["اتصل بالطبيب وحدد موعدًا للأسبوع القادم", "routine", "high"],
  ["Benachrichtigungseinstellungen überprüfen", "routine", "medium"],
  [
    "<b>Don't</b> &amp; **won't** open <script>alert(1)</script>",
    "dont",
    "low",
  ],
  ["Line one\nLine two\tafter a tab", "idea", "open"],
  ["WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW", "idea", "high"],
  [
    "Same name",
    "journal",
    "open",
    `${PASTED.repeat(12)}\n\n${"W".repeat(90)}\n\n\nاليوم كان طويلاً 今天很长 🧃`,
  ],
  ["Same name", "journal", "open"],
];

const MANY: Sample[] = Array.from({ length: 1284 }, (_, i) => {
  const [title, area, priority] = DEMO[i % DEMO.length] ?? [
    "Item",
    "do",
    "low",
  ];
  return [`${title} ${i + 1}`, area, priority];
});

export const SAMPLES: Record<string, Sample[]> = {
  demo: DEMO,
  worst: WORST,
  many: MANY,
  one: DEMO.slice(0, 1),
  empty: [],
};
