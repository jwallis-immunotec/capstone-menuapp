# AI & meal planning flow

This document describes how natural-language intake and recipe planning move through the app. Diagrams use [Mermaid](https://mermaid.js.org/); they render in GitHub, many IDEs, and documentation viewers.

## End-to-end

```mermaid
flowchart TB
  subgraph client["Browser — MealPlanner"]
    U[User types in chat]
    U --> INTAKE_REQ["POST /api/meal/intake"]
    INTAKE_REQ --> INTAKE_RES{phase?}
    INTAKE_RES -->|clarify / off_topic| CHAT[Append assistant message — stay in chat]
    INTAKE_RES -->|ready| MEAL_REQ["POST /api/meal"]
    MEAL_REQ --> UI[Show meal plan + recipe cards]
  end

  subgraph server_intake["Next.js — meal intake"]
    R_INT["app/api/meal/intake/route.ts"]
    RUN_I["runAnthropicIntakeTurn"]
    R_INT --> RUN_I
    RUN_I --> A1["Anthropic Messages API\n(intake system prompt + form snapshot)"]
  end

  subgraph server_meal["Next.js — meal pipeline"]
    R_MEAL["app/api/meal/route.ts"]
    RUN_P["runMealPipeline"]
    R_MEAL --> RUN_P
    RUN_P --> TMDB["TheMealDB API"]
    RUN_P --> FC["Firecrawl\n(optional — recipe search / backup)"]
    RUN_P --> A2["Anthropic\n(by-name: parse scraped pages,\nquery help when configured)"]
  end

  INTAKE_REQ --> R_INT
  MEAL_REQ --> R_MEAL
```

## Intake turn (chat → structured input)

```mermaid
flowchart TD
  M[Messages + form context JSON] --> GUARD{Last user message\nclearly off-topic?}
  GUARD -->|yes| OT[phase: off_topic\nno model call]
  GUARD -->|no| KEY{ANTHROPIC_API_KEY set?}
  KEY -->|no| E503[503 — not configured]
  KEY -->|yes| CALL["Anthropic: system + thread\n→ single JSON object"]
  CALL --> PARSE{Valid JSON?}
  PARSE -->|no prose / invalid| OT2[phase: off_topic]
  PARSE -->|ok| STATUS{status}
  STATUS -->|off_topic| OT3[phase: off_topic]
  STATUS -->|clarify| CL[phase: clarify\nquestions + message]
  STATUS -->|ready| MERGE["mergeWithContext + intakeAgent validation"]
  MERGE --> VAL{intakeAgent ok?}
  VAL -->|no| CL2[phase: clarify — ask what to change]
  VAL -->|yes| RDY[phase: ready\nmealPlanInput + note]
```

## Meal pipeline (`runMealPipeline`)

```mermaid
flowchart TD
  IN[MealPlanInput from API body] --> S1["intakeAgent\nvalidate pantry vs by_name,\nservings, time"]
  S1 -->|fail| ERR[400 + error message]
  S1 -->|ok| MODE{planMode}

  MODE -->|by_name| INTENT["byNameMultiResultIntentAgent\n(heuristic: multi-recipe cues)"]
  INTENT --> SEARCH["searchByNameAgent\nFirecrawl first, else TheMealDB\n+ Anthropic when used for extraction / queries"]
  SEARCH -->|fail| ERR2[400 + guidance]
  SEARCH -->|ok| FC_RES{Channel}

  MODE -->|pantry| SKIP[Skip name search]

  FC_RES -->|firecrawl| FR[External recipe object]
  FC_RES -->|themealdb list| LIST[Meal list + ranking]
  SKIP --> COMMON

  FR --> COMMON
  LIST --> COMMON

  subgraph COMMON["Shared planning steps"]
    PA["pantryAgent\nnormalize ingredient lines"]
    SA["styleAgent\ncuisine → template profile"]
    PL["plannerAgent\npick entree + sides from templates"]
  end

  COMMON --> MERGE2["mergeTheMealDbIntoPlan\nor entreeOnlyPlanFromRecipe"]
  MERGE2 --> BACKUP{pantry mode and\nno entree recipe?}
  BACKUP -->|yes| FC_B["Firecrawl backup search"]
  BACKUP -->|no| OUT[MealPlanResult + agentNotes]
  FC_B --> OUT
```

## External services & env vars (reference)

| Area            | Service / data        | Typical env / config        |
|-----------------|-------------------------|-----------------------------|
| Intake chat     | Anthropic Messages      | `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` |
| By-name recipes | Firecrawl search/scrape | `FIRECRAWL_API_KEY`         |
| Recipe catalog  | TheMealDB               | Public HTTP API             |
| Recipe parsing  | Anthropic (in by-name flow) | Same as intake          |

Heuristic steps (`intakeAgent`, `byNameMultiResultIntentAgent`, `pantryAgent`, `styleAgent`, `plannerAgent`) run on the server without calling a model; they shape inputs and select templates before external recipe data is merged in.
