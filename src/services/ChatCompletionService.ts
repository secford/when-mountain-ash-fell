
import OpenAI from "openai";
import retry from "async-retry";

export type ChatRequestParams =
    OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;

export type ToolHandler = (
    name: string,
    args: unknown,
) => Promise<unknown> | unknown;

export class ChatCompletionService {
  private openai: OpenAI;

  constructor(apiKey: string, baseURL?: string) {
    this.openai = new OpenAI({ apiKey, baseURL });
  }

  async send(
      params: ChatRequestParams,
      toolHandler?: ToolHandler,
      maxIterations: number = 10,
  ): Promise<string> {
    return retry(
        async () => {
          const messages = params.messages ? [...params.messages] : [];
          const first = await this.openai.chat.completions.create({
            ...params,
            messages,
          });
          let message = first.choices[0].message;
          let iterations = 0;
          messages.push(this.toAssistantMessage(message));
          while (
              message.tool_calls &&
              message.tool_calls.length > 0 &&
              iterations < maxIterations
              ) {
            message = await this.processCompletionWithTools(
                params,
                messages,
                message.tool_calls,
                toolHandler,
            );
            messages.push(this.toAssistantMessage(message));
            iterations++;
          }
          if (
              iterations >= maxIterations &&
              message.tool_calls &&
              message.tool_calls.length > 0
          ) {
            throw new Error(
                `Max tool iteration reached ${iterations}, but tool call returned.`,
            );
          }
          return message?.content?.toString() || "";
        },
        { retries: 3, minTimeout: 500 },
    );
  }

  private async processCompletionWithTools(
      params: ChatRequestParams,
      messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
      toolCalls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[],
      toolHandler?: ToolHandler,
  ): Promise<OpenAI.Chat.Completions.ChatCompletionMessage> {
    console.log("Processing completion with tool calls", toolCalls);
    for (const toolCall of toolCalls) {
      if (toolCall.type !== "function") continue;
      if (!toolCall.function.arguments) continue;
      const functionName = toolCall.function.name;
      const functionArgs = JSON.parse(toolCall.function.arguments);
      if (!toolHandler)
        throw new Error(`No tool handler provided for ${functionName}`);
      const functionResponse = await toolHandler(functionName, functionArgs);
      const toolCallBody = {
        role: "tool",
        tool_call_id: toolCall.id,
        content: JSON.stringify(functionResponse),
      } as OpenAI.Chat.Completions.ChatCompletionMessageParam;
      messages.push(toolCallBody);
      console.log("Update messages with tool call", toolCallBody);
    }
    const nextParams: ChatRequestParams = {
      ...params,
      messages,
    } as ChatRequestParams;
    console.log("Sending tool completion request with params", nextParams);
    const resp = await this.openai.chat.completions.create(nextParams);
    return resp.choices[0].message;
  }

  private toAssistantMessage(
      message: OpenAI.Chat.Completions.ChatCompletionMessage,
  ): OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam {
    const assistantMessage: OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam =
        {
          role: "assistant",
        };

    if (typeof message.content === "string") {
      assistantMessage.content = message.content;
    }

    if (message.tool_calls) {
      assistantMessage.tool_calls = message.tool_calls;
    }

    if (message.refusal) {
      assistantMessage.refusal = message.refusal;
    }

    return assistantMessage;
  }
}
