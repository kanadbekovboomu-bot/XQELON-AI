/**
 * AI Agents and tool execution contracts for XQELON AI (planned for Stage 4+).
 */

export interface AgentToolDefinition {
  name: string;
  description: string;
  requiresUserApproval: boolean;
  inputSchema: Record<string, unknown>;
}

export interface AgentDefinition {
  id: string;
  name: string;
  goal: string;
  allowedTools: string[];
  preferredModelId?: string;
}

export interface AgentRunContext {
  conversationId: string;
  userId?: string;
  signal?: AbortSignal;
}

export interface AgentRunner {
  execute(agent: AgentDefinition, input: string, context: AgentRunContext): Promise<never>;
}
