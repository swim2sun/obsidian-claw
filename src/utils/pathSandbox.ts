/**
 * Path sandbox — restricts file operations to the vault directory.
 *
 * Prevents path traversal attacks (e.g. ../../etc/passwd) by resolving
 * the absolute path and verifying it stays within the allowed root.
 */

const path = require("node:path") as typeof import("node:path");

/**
 * Validate that a file path stays within the allowed root directory.
 *
 * @param filePath  The path to validate (relative or absolute)
 * @param rootDir   The root directory to constrain to (usually vault path)
 * @returns The resolved absolute path
 * @throws Error if the path escapes the root directory
 */
export function validatePath(filePath: string, rootDir: string): string {
  const absolutePath = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(rootDir, filePath);

  // Normalize both paths for comparison
  const normalizedRoot = path.resolve(rootDir) + path.sep;
  const normalizedPath = path.resolve(absolutePath);

  // The path must be inside the root directory (or be the root itself)
  if (
    normalizedPath !== path.resolve(rootDir) &&
    !normalizedPath.startsWith(normalizedRoot)
  ) {
    throw new Error(
      `Access denied: path "${filePath}" resolves to "${normalizedPath}" which is outside the vault directory "${rootDir}".`
    );
  }

  return absolutePath;
}
