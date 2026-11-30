export const TECH_STACK = {
  mlData: ['Python', 'SQL', 'PyTorch', 'TensorFlow', 'scikit-learn', 'CatBoost', 'SetFit', 'pandas', 'Hugging Face', 'ONNX'],
  llmsAgents: ['LangGraph', 'LangChain', 'PydanticAI', 'LiteLLM', 'MCP', 'vLLM', 'Ollama', 'LiveKit', 'RAGAS'],
  dataStores: ['PostgreSQL + pgvector', 'Neo4j / Graphiti', 'Redis', 'DuckDB', 'LanceDB', 'SQLite'],
  web: ['TypeScript', 'React', 'Next.js', 'Svelte 5', 'Astro', 'FastAPI', 'Rust', 'Tauri 2'],
  infraMlops: ['Docker', 'AWS', 'Cloudflare Workers', 'Linux', 'MLflow', 'Weights & Biases', 'Raspberry Pi']
} as const

export type TechStack = typeof TECH_STACK
