# Repository sources

The [Node functions](api.md#node-workflows) use `NodeSourceProvider` to read
files and Git history. Applications such as browser editors and Jupyter
extensions can supply a provider backed by their own repository service.

## Analysis source

The [host-neutral functions](api.md#host-neutral-workflows) accept an
`AnalysisSource`. The source interfaces are exported from `@astra-spec/sdk`
and `@astra-spec/sdk/resolver`.

```ts
interface AnalysisSource {
  readonly reader: Tree;
  readonly folder: string;
  readonly provider: SourceProvider;
}
```

`folder` is the requested directory relative to the tree root. Paths use POSIX
separators. The SDK reads the root `astra.yaml` even when the request starts
in a sub-analysis.

| Interface | Responsibilities |
| --- | --- |
| `SourceProvider` | Open working trees and commits, resolve declarations and control offline access |
| `Tree` | Read files in a working tree or commit, inspect entries and tracking, and follow recognised stand-ins |
| `Repository` | Query HEAD, commits, ancestry, the default remote, shallow history boundaries and tracked paths |
| `Entry` | Identify a file, folder, symlink or Git link by `EntryKind` |
| `FollowedFile` | Read the content behind a stand-in |
| `Digest` | Give a content hash and size |

A provider resolves a `Declaration` to a `DeclarationSource`. Its
`DeclarationOutcome` is `reached`, `outside`, `missing`, `absent` or
`unreachable`. A filesystem-only service also needs Git metadata to determine
commit ancestry, file tracking and submodule boundaries.

Ordinary source reads never follow symlinks. Implement `Tree.follow` for
recognised large-file stand-ins. Both `Tree` and `FollowedFile` can supply
streaming digests and optional `chunks` methods. Without `chunks`, the SDK
falls back to a whole-file read.

## Node provider

Use the built-in provider directly to pass a working tree to host-neutral code.

```ts
import { NodeSourceProvider } from "@astra-spec/sdk/node";
import { resolve } from "@astra-spec/sdk/resolver";

const provider = new NodeSourceProvider({ offline: true });
const source = await provider.worktree();
const analysis = await resolve(source);
console.log(analysis.results);
```

The Node provider recognises Git LFS and git-annex stand-ins at the declared
file path. It reads bounded prefixes to identify pointers and streams files
for hashing. A source caches directory and object lookups during an operation.
Open a fresh source after structural changes to the working tree.

## Git history and cache

Local declarations stay within one repository. A declaration with a commit
must reach a repository root. The provider reads Git objects without checking
out the commit. It uses the user's Git authentication settings with interactive
password prompts disabled.

For remote declarations the provider fetches commits into a cache. In a
shallow clone, it can also fetch a missing commit and the history needed to
check its ancestry from the default remote. The local clone stays unchanged.
Use [`offline`](api.md#options) to restrict reads to local and cached objects.

The cache supports both SHA-1 and SHA-256 repositories. An existing cache with
the wrong Git object format raises `CacheError`. Choose a fresh directory
with `cacheDir` or `ASTRA_CACHE_DIR`.
