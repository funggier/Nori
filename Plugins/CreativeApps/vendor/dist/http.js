import { createServer } from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { createGatewayServer } from "./gateway.js";
export async function startGatewayHttp(manager, options, connections) {
    const handler = createMcpHandler(() => createGatewayServer(manager, connections).server);
    const nodeHandler = toNodeHandler(handler);
    const validateHost = localhostHostValidation();
    const validateOrigin = localhostOriginValidation();
    const server = createServer((req, res) => {
        const requestUrl = new URL(req.url ?? "/", "http://" + (req.headers.host ?? "localhost"));
        if (requestUrl.pathname !== options.path) {
            res.writeHead(404, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "not_found" }));
            return;
        }
        if (!validateHost(req, res) || !validateOrigin(req, res))
            return;
        void nodeHandler(req, res);
    });
    await new Promise((resolve, reject) => {
        const onError = (error) => reject(error);
        server.once("error", onError);
        server.listen(options.port, options.host, () => {
            server.off("error", onError);
            resolve();
        });
    });
    const address = server.address();
    if (!address || typeof address === "string") {
        await new Promise((resolve) => server.close(() => resolve()));
        await handler.close();
        throw new Error("VGate HTTP listener did not expose a TCP address.");
    }
    const port = address.port;
    const url = "http://" + options.host + ":" + port + options.path;
    return {
        server,
        url,
        async close() {
            await new Promise((resolve, reject) => {
                server.close((error) => error ? reject(error) : resolve());
            });
            await handler.close();
        }
    };
}
//# sourceMappingURL=http.js.map