---
name: knowledge-graph
description: Turn text into a knowledge graph of entities and relationships. Use when asked to map, connect or graph the concepts, people or facts in a source.
---
# Build a knowledge graph

## Steps
1. **Find entities.** People, organisations, places, concepts, products, events. Keep those the text says something about; skip passing mentions.
2. **Merge duplicates.** One entity per real thing. Use the fullest name and keep other spellings as aliases.
3. **Find relationships.** Each is `source -> relation -> target`, with a short verb phrase in active voice (`founded`, `causes`, `is part of`).
4. **Ground every relationship.** Attach a short quote or paraphrase from the source. If the text does not support it, leave it out.
5. **Check.** Both ends of every relationship are listed entities. Drop entities with no relationship unless they are central to the topic.

## Saving
If you have the tools `create_entities` and `create_relations`, save the graph with them: entity name, type and observations (the supporting facts), then the relations. Search first with `search_nodes` so you extend existing entities instead of adding copies. If your instruction says not to change memory, do not save.

## Output
Reply with this JSON, then one Mermaid `graph LR` diagram of the same relationships.

```json
{
  "entities": [{"name": "", "type": "", "aliases": []}],
  "relations": [{"source": "", "relation": "", "target": "", "evidence": ""}]
}
```

Aim for the 10 to 30 most important relationships unless asked for more.
