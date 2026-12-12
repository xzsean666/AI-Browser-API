import http from "node:http";

function extractTargetUrl(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const content = messages[i]?.content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.map((p) => p?.text ?? "").join("\n")
          : "";
    const match = /https?:\/\/[^\s"'<>)]+/i.exec(text);
    if (match) {
      return match[0];
    }
  }
  return null;
}

function collectText(messages) {
  return messages
    .map((m) => {
      if (typeof m?.content === "string") return m.content;
      if (Array.isArray(m?.content)) {
        return m.content.map((p) => p?.text ?? "").join("\n");
      }
      return "";
    })
    .join("\n");
}

function buildCompletion(model, message) {
  return {
    id: `chatcmpl-mock-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: model || "mock-model",
    choices: [
      {
        index: 0,
        message,
        finish_reason: message.tool_calls ? "tool_calls" : "stop",
      },
    ],
    usage: {
      prompt_tokens: 32,
      completion_tokens: 16,
      total_tokens: 48,
    },
  };
}

export function createMockLlmHandler() {
  return (req, res) => {
    if (req.method === "GET" && (req.url === "/health" || req.url === "/v1/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "mock-model", object: "model" }] }));
      return;
    }

    if (req.method !== "POST" || (!req.url?.endsWith("/chat/completions"))) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid JSON" }));
        return;
      }

      const messages = Array.isArray(body.messages) ? body.messages : [];
      const tools = Array.isArray(body.tools) ? body.tools : [];
      const hasPythonTool = tools.some((t) => t?.function?.name === "python");
      const hasFinishTool = tools.some((t) => t?.function?.name === "finish");
      const allText = collectText(messages);

      // 1. Model connectivity test or non-tool verifier prompt
      if (!hasPythonTool && !hasFinishTool) {
        const isVerifier =
          allText.includes("confidence") ||
          allText.includes("passed") ||
          allText.includes("verification");
        const content = isVerifier
          ? JSON.stringify({
              passed: true,
              confidence: 0.96,
              reason: "Mock verifier confirmed task execution output matches goal",
              errorCode: null,
            })
          : "pong";

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(buildCompletion(body.model, { role: "assistant", content })));
        return;
      }

      // 2. Browser-Use 1.0.12 two-turn execution loop (python -> finish)
      const toolResults = messages.filter((m) => m?.role === "tool");
      const targetUrl = extractTargetUrl(messages);

      if (toolResults.length === 0 && hasPythonTool) {
        const codeLines = [
          targetUrl ? `goto_url(${JSON.stringify(targetUrl)})` : null,
          "info = page_info()",
          "text = js('document.body ? document.body.innerText.slice(0, 400) : \"\"')",
          "print('INFO:', info)",
          "print('TEXT:', text)",
        ].filter(Boolean);

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            buildCompletion(body.model, {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call_mock_python_1",
                  type: "function",
                  function: {
                    name: "python",
                    arguments: JSON.stringify({ code: codeLines.join("\n") }),
                  },
                },
              ],
            }),
          ),
        );
        return;
      }

      const lastToolOutput = collectText(toolResults.slice(-1));
      const wantsCaptchaPause =
        allText.includes("NEEDS_HUMAN_CAPTCHA") || lastToolOutput.includes("CAPTCHA_CHALLENGE");

      const finishArgs = wantsCaptchaPause
        ? {
            result: "[NEEDS_HUMAN:captcha_required] Mock LLM observed captcha gate",
            success: false,
          }
        : {
            result: JSON.stringify({
              verified: true,
              targetUrl,
              observedText: lastToolOutput.slice(0, 300),
            }),
            success: true,
          };

      if (hasFinishTool) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            buildCompletion(body.model, {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call_mock_finish_1",
                  type: "function",
                  function: {
                    name: "finish",
                    arguments: JSON.stringify(finishArgs),
                  },
                },
              ],
            }),
          ),
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          buildCompletion(body.model, {
            role: "assistant",
            content: finishArgs.result,
          }),
        ),
      );
    });
  };
}

export async function startMockLlmServer({ host = "127.0.0.1", port = 0 } = {}) {
  const server = http.createServer(createMockLlmHandler());
  await new Promise((resolve) => server.listen(port, host, resolve));
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  return {
    server,
    port: actualPort,
    baseUrl: `http://${host}:${actualPort}/v1`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.MOCK_LLM_PORT ?? 9900);
  const host = process.env.MOCK_LLM_HOST ?? "0.0.0.0";
  const instance = await startMockLlmServer({ host, port });
  console.log(`Mock LLM listening on ${instance.baseUrl}`);
}
