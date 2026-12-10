// Just enough of Deno for plain `tsc` to check supabase/functions/ without a
// Deno toolchain. CI runs it; see .github/workflows/ci.yml.
//
// Keep these narrow. A shim that claims more than the runtime offers hides the
// very mistakes this check is for, so add a member only when a function needs
// it, and type it as Deno documents it.

declare namespace Deno {
  interface Env {
    get(key: string): string | undefined;
  }
  const env: Env;
  function serve(handler: (request: Request) => Response | Promise<Response>): unknown;
}

// Deno resolves these URLs at deploy time. Point each one at the same package
// installed for the web app, so calls are checked against real types. The web
// app pins a newer supabase-js than the functions import; a call that only the
// newer one accepts would slip through, which is a known limit of this check.
declare module 'https://esm.sh/@supabase/supabase-js@2.45.0' {
  export * from '@supabase/supabase-js';
}

declare module 'https://deno.land/std@0.190.0/http/server.ts' {
  export function serve(handler: (request: Request) => Response | Promise<Response>): Promise<void>;
}

// Not a web-app dependency, so describe only what generate-review-reply uses.
declare module 'npm:@anthropic-ai/sdk@1.18.0' {
  interface ClientOptions {
    apiKey?: string;
    maxRetries?: number;
    timeout?: number;
  }
  interface TextBlock {
    type: 'text';
    text: string;
  }
  interface OtherBlock {
    type: 'thinking' | 'redacted_thinking' | 'tool_use' | 'server_tool_use';
  }
  interface Message {
    content: Array<TextBlock | OtherBlock>;
    stop_reason: string | null;
  }
  interface MessageCreateParams {
    model: string;
    max_tokens: number;
    system?: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    temperature?: number;
    output_config?: { effort?: 'low' | 'medium' | 'high' | 'max' };
  }

  class APIError extends Error {
    readonly status: number | undefined;
  }
  class APIConnectionError extends APIError {}
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class RateLimitError extends APIError {}
  class InternalServerError extends APIError {}

  export default class Anthropic {
    constructor(options?: ClientOptions);
    messages: { create(params: MessageCreateParams): Promise<Message> };

    static APIError: typeof APIError;
    static APIConnectionError: typeof APIConnectionError;
    static AuthenticationError: typeof AuthenticationError;
    static PermissionDeniedError: typeof PermissionDeniedError;
    static RateLimitError: typeof RateLimitError;
    static InternalServerError: typeof InternalServerError;
  }
}
