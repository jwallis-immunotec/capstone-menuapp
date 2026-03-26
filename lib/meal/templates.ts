import type { CookMethod, DishSuggestion } from "./types";

type Template = {
  cuisines: string[];
  methods: CookMethod[];
  maxMinutes: number;
  entree: Omit<DishSuggestion, "role">;
  sides: Omit<DishSuggestion, "role">[];
};

const TEMPLATES: Template[] = [
  {
    cuisines: ["italian", "mediterranean", "european"],
    methods: ["stovetop", "oven", "no_preference"],
    maxMinutes: 45,
    entree: {
      name: "Lemon-garlic skillet chicken with herbs",
      why: "Uses common proteins and pantry staples; one-pan friendly.",
      usesFromPantry: [],
      mightNeed: ["chicken thighs or breasts", "lemon", "fresh or dried herbs"],
    },
    sides: [
      {
        name: "Simple arugula salad with olive oil and parmesan",
        why: "Bright contrast to a rich main; minimal cook time.",
        usesFromPantry: [],
        mightNeed: ["arugula", "parmesan", "olive oil"],
      },
      {
        name: "Roasted cherry tomatoes",
        why: "Hands-off in the oven while the main finishes on the stove.",
        usesFromPantry: [],
        mightNeed: ["cherry tomatoes", "olive oil"],
      },
    ],
  },
  {
    cuisines: ["mexican", "latin", "tex-mex"],
    methods: ["stovetop", "oven", "slow_cooker", "no_preference"],
    maxMinutes: 50,
    entree: {
      name: "Sheet-pan or skillet fajitas",
      why: "Flexible with whatever protein and peppers you have.",
      usesFromPantry: [],
      mightNeed: ["bell peppers", "onion", "tortillas or rice"],
    },
    sides: [
      {
        name: "Cilantro-lime rice or cauliflower rice",
        why: "Fills the plate and soaks up spices from the main.",
        usesFromPantry: [],
        mightNeed: ["rice or cauliflower", "lime", "cilantro"],
      },
      {
        name: "Black beans with cumin and garlic",
        why: "Cheap, fast, and rounds out protein and fiber.",
        usesFromPantry: [],
        mightNeed: ["canned black beans"],
      },
    ],
  },
  {
    cuisines: ["asian", "japanese", "chinese", "korean", "thai"],
    methods: ["stovetop", "no_preference"],
    maxMinutes: 40,
    entree: {
      name: "Stir-fry with ginger, soy, and quick vegetables",
      why: "Built for whatever protein and veg are in the fridge.",
      usesFromPantry: [],
      mightNeed: ["soy sauce", "ginger", "garlic", "neutral oil"],
    },
    sides: [
      {
        name: "Steamed jasmine rice or noodles",
        why: "Classic base that pairs with bold stir-fry sauces.",
        usesFromPantry: [],
        mightNeed: ["rice or noodles"],
      },
      {
        name: "Quick cucumber salad with rice vinegar",
        why: "Cool, crunchy contrast to a hot, savory main.",
        usesFromPantry: [],
        mightNeed: ["cucumber", "rice vinegar", "sesame oil (optional)"],
      },
    ],
  },
  {
    cuisines: ["american", "comfort", "bbq"],
    methods: ["oven", "grill", "stovetop", "air_fryer", "no_preference"],
    maxMinutes: 60,
    entree: {
      name: "Roasted or grilled protein with a simple dry rub",
      why: "Works with chicken, pork chops, or firm tofu.",
      usesFromPantry: [],
      mightNeed: ["paprika", "brown sugar or honey", "garlic powder"],
    },
    sides: [
      {
        name: "Roasted potatoes or sweet potatoes",
        why: "Same oven or grill timing as many mains.",
        usesFromPantry: [],
        mightNeed: ["potatoes", "oil", "salt"],
      },
      {
        name: "Coleslaw or green salad",
        why: "Fresh crunch balances smoky or roasted flavors.",
        usesFromPantry: [],
        mightNeed: ["cabbage or greens", "vinegar or lemon"],
      },
    ],
  },
  {
    cuisines: ["indian", "south asian"],
    methods: ["stovetop", "slow_cooker", "no_preference"],
    maxMinutes: 55,
    entree: {
      name: "Quick chickpea or lentil curry",
      why: "Pantry-friendly and forgiving with spice levels.",
      usesFromPantry: [],
      mightNeed: ["canned chickpeas or lentils", "coconut milk or yogurt", "curry powder or garam masala"],
    },
    sides: [
      {
        name: "Basmati rice or naan",
        why: "Soaks up sauce and completes the plate.",
        usesFromPantry: [],
        mightNeed: ["rice or flatbread"],
      },
      {
        name: "Cucumber raita or plain yogurt",
        why: "Cools heat and adds creaminess.",
        usesFromPantry: [],
        mightNeed: ["yogurt", "cucumber (optional)"],
      },
    ],
  },
  {
    cuisines: ["any", "surprise", "healthy", "light"],
    methods: [
      "stovetop",
      "oven",
      "grill",
      "slow_cooker",
      "air_fryer",
      "no_preference",
    ],
    maxMinutes: 35,
    entree: {
      name: "Grain bowl with roasted veg and a punchy dressing",
      why: "Modular: use what you have, mix textures and colors.",
      usesFromPantry: [],
      mightNeed: ["grains (rice, quinoa, farro)", "mixed vegetables", "lemon or vinegar"],
    },
    sides: [
      {
        name: "Simple soup (tomato, lentil, or miso)",
        why: "Adds warmth without competing with the bowl.",
        usesFromPantry: [],
        mightNeed: ["broth or miso", "canned tomatoes or lentils"],
      },
      {
        name: "Fresh fruit or citrus segments",
        why: "Light finish after a hearty bowl.",
        usesFromPantry: [],
        mightNeed: ["seasonal fruit"],
      },
    ],
  },
];

function normalizeCuisine(raw: string): string {
  return raw.trim().toLowerCase();
}

function scoreTemplate(
  cuisineKey: string,
  method: CookMethod,
  timeMinutes: number,
  t: Template
): number {
  let score = 0;
  const c = cuisineKey || "any";
  // Give cuisine/style intent enough weight to avoid tie-falling to first template.
  if (t.cuisines.some((x) => c.includes(x) || x.includes(c))) score += 4;
  if (t.cuisines.includes("any") && score === 0) score += 1;
  if (t.methods.includes(method) || t.methods.includes("no_preference"))
    score += 2;
  if (method === "no_preference") score += 1;
  if (timeMinutes <= t.maxMinutes) score += 2;
  else score -= 1;
  return score;
}

export function pickTemplate(
  cuisineKey: string,
  method: CookMethod,
  timeMinutes: number
): Template {
  let best = TEMPLATES[TEMPLATES.length - 1]!;
  let bestScore = -Infinity;
  for (const t of TEMPLATES) {
    const s = scoreTemplate(cuisineKey, method, timeMinutes, t);
    if (s > bestScore) {
      bestScore = s;
      best = t;
    }
  }
  return best;
}

function tokenOverlap(pantryTokens: Set<string>, text: string): string[] {
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  const hits: string[] = [];
  for (const w of words) {
    if (pantryTokens.has(w)) hits.push(w);
  }
  return [...new Set(hits)];
}

export function personalizeDishes(
  template: Template,
  pantryItems: string[]
): { entree: DishSuggestion; sides: DishSuggestion[] } {
  const tokens = new Set(
    pantryItems.flatMap((i) =>
      i
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2)
    )
  );

  const entree: DishSuggestion = {
    ...template.entree,
    role: "entree",
    usesFromPantry: tokenOverlap(
      tokens,
      `${template.entree.name} ${template.entree.mightNeed.join(" ")}`
    ),
  };

  const sides: DishSuggestion[] = template.sides.map((s) => ({
    ...s,
    role: "side",
    usesFromPantry: tokenOverlap(tokens, `${s.name} ${s.mightNeed.join(" ")}`),
  }));

  return { entree, sides };
}

export { normalizeCuisine };
