import express from "express";

import logger from "@/utils/logger";

import { clientDocumentsEnabled } from "../../lib/oauth/client-document";
import {
  OWN_CLIENT_DOCUMENT_PATH,
  ownClientDocument,
} from "../../lib/oauth/own-client-document";
import { getBaseUrl } from "./utils";

const metadataRouter = express.Router();

/**
 * OAuth 2.0 Protected Resource Metadata endpoint
 * Implementation follows RFC 9728 and MCP OAuth specification
 * https://datatracker.ietf.org/doc/rfc9728/
 * https://modelcontextprotocol.io/specification/draft/basic/authorization
 */
metadataRouter.get(
  "/.well-known/oauth-protected-resource",
  async (req, res) => {
    try {
      const baseUrl = getBaseUrl(req);

      // For MCP implementation, we point to our better-auth OAuth server
      // The authorization server is hosted at the same base URL
      const authServerUrl = baseUrl;

      // Ensure the resource URL has a trailing slash for OAuth validation
      // This is required by RFC 9728 for exact resource matching
      const resourceUrl = baseUrl.endsWith("/") ? baseUrl : baseUrl + "/";

      const metadata = {
        // Resource identifier - the protected resource's canonical URI
        resource: resourceUrl,

        // List of OAuth authorization server issuer identifiers
        // Point to our better-auth authorization server
        authorization_servers: [authServerUrl],

        // Supported bearer token methods (required by RFC 9728)
        bearer_methods_supported: ["header"],

        // OAuth scopes supported by this protected resource
        // MCP requires admin scope for full access
        scopes_supported: [
          "admin", // Administrative access to all MCP resources
        ],

        // Resource name for display purposes
        resource_name: "MetaMCP Protected Resource",

        // OAuth 2.0 DPoP support (disabled for now)
        dpop_bound_access_tokens_required: false,

        // Authorization details types supported (for fine-grained access)
        authorization_details_types_supported: ["mcp_endpoint_access"],

        // Resource server capabilities
        resource_server_capabilities: {
          // Supported token formats
          token_types_supported: ["Bearer"],

          // Token introspection support (proxied through frontend)
          introspection_endpoint: `${baseUrl}/oauth/introspect`,

          // Revocation support (proxied through frontend)
          revocation_endpoint: `${baseUrl}/oauth/revoke`,
        },
      };

      res.set({
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=3600", // Cache for 1 hour
        "Access-Control-Allow-Origin": "*", // Allow CORS for discovery
        "Access-Control-Allow-Methods": "GET",
        "Access-Control-Allow-Headers": "Content-Type",
      });

      return res.json(metadata);
    } catch (error) {
      logger.error(
        "Error generating OAuth protected resource metadata:",
        error,
      );
      return res.status(500).json({
        error: "internal_server_error",
        error_description: "Failed to generate OAuth metadata",
      });
    }
  },
);

/**
 * OAuth 2.0 Authorization Server Metadata endpoint
 * This provides discovery information for MCP-compatible OAuth endpoints
 * Implementation follows RFC 8414 for OAuth 2.0 Authorization Server Metadata
 */
metadataRouter.get(
  "/.well-known/oauth-authorization-server",
  async (req, res) => {
    try {
      const baseUrl = getBaseUrl(req);

      const metadata = {
        // Issuer identifier. Clients compare it, character for character,
        // with the authorization server advertised by the protected resource
        // metadata above (RFC 8414 §3.3): same value, no trailing slash.
        issuer: baseUrl,

        // MCP-compatible OAuth endpoints (proxied through frontend)
        authorization_endpoint: `${baseUrl}/oauth/authorize`,
        token_endpoint: `${baseUrl}/oauth/token`,
        registration_endpoint: `${baseUrl}/oauth/register`,
        userinfo_endpoint: `${baseUrl}/oauth/userinfo`,

        // Supported response types (required by RFC 8414)
        response_types_supported: ["code"],

        // Supported response modes
        response_modes_supported: ["query"],

        // Supported grant types for MCP
        grant_types_supported: ["authorization_code", "refresh_token"],

        // Authentication methods
        token_endpoint_auth_methods_supported: [
          "client_secret_basic",
          "client_secret_post",
          "none",
        ],

        // Token revocation endpoint
        revocation_endpoint: `${baseUrl}/oauth/revoke`,

        // Code challenge methods - PKCE support (OAuth 2.1 compliant)
        code_challenge_methods_supported: ["S256"],

        // Clients may be named by the address of a document that describes
        // them, instead of registering
        client_id_metadata_document_supported: clientDocumentsEnabled(),

        // Answers say which server they come from (RFC 9207)
        authorization_response_iss_parameter_supported: true,

        // OAuth 2.1 compliance indicators
        require_pushed_authorization_requests: false,
        require_request_uri_registration: false,
      };

      res.set({
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=3600", // Cache for 1 hour
        "Access-Control-Allow-Origin": "*", // Allow CORS for discovery
        "Access-Control-Allow-Methods": "GET",
        "Access-Control-Allow-Headers": "Content-Type",
      });

      return res.json(metadata);
    } catch (error) {
      logger.error(
        "Error generating OAuth authorization server metadata:",
        error,
      );
      return res.status(500).json({
        error: "server_error",
        error_description: "Failed to generate authorization server metadata",
      });
    }
  },
);

/**
 * MetaMCP as an OAuth client of the MCP servers it connects to: the document
 * their authorization servers read when it does not register with them.
 */
metadataRouter.get(OWN_CLIENT_DOCUMENT_PATH, (_req, res) => {
  const document = ownClientDocument();
  if (!document) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.set("Cache-Control", "public, max-age=3600").json(document);
});

export default metadataRouter;
