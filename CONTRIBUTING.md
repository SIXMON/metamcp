# Contributing to MetaMCP

We welcome contributions to MetaMCP! This guide will help you get started.

## Development Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/metatool-ai/metamcp.git
   cd metamcp
   ```

2. Install dependencies:
   ```bash
   pnpm install
   ```

3. Set up environment:
   ```bash
   cp example.env .env
   ```

4. Start development:
   ```bash
   pnpm dev
   ```
### **🐳 Docker Development with Hot Reload**

For development with Docker that includes hot reloading for both frontend and backend:

```bash
# Start development environment with hot reload
pnpm run dev:docker

# Stop development environment
pnpm run dev:docker:down

# Clean up development environment (removes volumes)
pnpm run dev:docker:clean
```

**Features:**
- 🔄 **Hot Reload**: Both frontend (Next.js) and backend (Express) automatically reload on code changes
- 🐳 **Containerized**: Full development environment in Docker with PostgreSQL
- 📊 **Ports**: Frontend on 12008, Backend on 12009, PostgreSQL on 9433
- 🛠️ **Development Tools**: Includes all necessary development dependencies and tools

**Requirements:**
- Docker and Docker Compose installed
- `.env` file configured (copy from `example.env`)

**Note:** The first run may take longer as it builds the development image. Subsequent runs will be faster.

## OpenID Connect (OIDC) Provider Setup

MetaMCP supports OpenID Connect authentication for enterprise SSO integration. This is optional and can be configured alongside the default email/password authentication.

### Configuration

To enable OIDC authentication, add the following environment variables to your `.env` file:

#### Required Variables
```bash
OIDC_CLIENT_ID=your-oidc-client-id
OIDC_CLIENT_SECRET=your-oidc-client-secret
OIDC_DISCOVERY_URL=https://your-provider.com/.well-known/openid-configuration
```

#### Optional Configuration
```bash
OIDC_AUTHORIZATION_URL=https://your-provider.com/auth/authorize  # Default: the one of the discovery document
OIDC_PROVIDER_ID=oidc                    # Default: "oidc"
OIDC_SCOPES=openid email profile         # Default: "openid email profile"
OIDC_PKCE=true                          # Default: true (recommended for security)
```

### Usage

Once configured, users will see a "Login with OIDC" button on the login page. The authentication flow follows the OpenID Connect Authorization Code flow with PKCE for enhanced security.

### Security Considerations

- PKCE (Proof Key for Code Exchange) is enabled by default for enhanced security
- The redirect URI is automatically configured as `${APP_URL}/api/auth/oauth2/callback/oidc`
- Ensure your OIDC provider is configured to allow this redirect URI
- ID tokens are verified: signature (against the provider's JWKS), issuer, audience and nonce. The provider must sign them with a published key (RS256, ES256...), not with the client secret (HS256)

### Troubleshooting

**Common Issues:**

1. **Invalid Redirect URI**: Ensure your OIDC provider allows `${APP_URL}/api/auth/oauth2/callback/oidc`
2. **Scope Issues**: Some providers require specific scopes beyond the default `openid email profile`
3. **User Creation**: Users are automatically created on first login. Ensure your provider returns email and name claims
4. **`unable_to_get_user_info`**: The ID token was refused. Check that the provider signs with a key of its JWKS, and that the `issuer` of the discovery document is the `iss` of its tokens (use the public address in `OIDC_DISCOVERY_URL`)
5. **"Provider not found"** on the login page: the discovery document could not be read. MetaMCP reads it at startup, and again at the next sign-in when that failed

**Debug Mode:**

Set `LOG_LEVEL=all` to see detailed OIDC flow information.

**Tests:**

`apps/backend/src/routers/auth.integration.test.ts` signs in against a small OIDC provider (`apps/backend/src/test/fake-oidc-provider.ts`). Run it with `pnpm --filter backend test:integration`.

## How to Contribute

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/your-feature-name`
3. Make your changes
4. Test your changes
5. Commit your changes: `git commit -m "Description of changes"`
6. Push to your fork: `git push origin feature/your-feature-name`
7. Open a Pull Request

## Pull Request Guidelines

- Provide a clear description of the changes
- Explain how to test (human test is fine)

## Issues

- Use GitHub Issues to report bugs or request features
- Search existing issues before creating new ones
- Provide detailed information and reproduction steps for bugs

## License

By contributing to MetaMCP, you agree that your contributions will be licensed under the MIT License. 