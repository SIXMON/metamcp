/** The version of MetaMCP that runs; set when the Docker image is built. */
export const VERSION = process.env.METAMCP_VERSION?.trim() || "0.0.0-dev";
