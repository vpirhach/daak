// The OpenAI chat-completions wire format. OpenRouter, Ollama and vLLM all accept it, so one
// client covers hosted, local and (from step 8) GPU models.

export interface ToolCall {
  id: string; // the model invents this; the tool result must echo it back
  type: "function";
  function: {
    name: string;
    // REVIEW: arguments arrive as a JSON *string* written by the model, not as an object.
    // It can be malformed or miss fields, so the loop parses it defensively.
    arguments: string;
  };
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type AssistantMessage = Extract<ChatMessage, { role: "assistant" }>;

// What the model is told about a tool: name, purpose, and a JSON Schema for its arguments.
export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: object };
}

export interface Usage {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

export interface ChatResponse {
  message: AssistantMessage;
  usage: Usage;
}
