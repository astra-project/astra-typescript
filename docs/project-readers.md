# Repository sources

The host-neutral engine takes an `AnalysisSource`:

```ts
interface AnalysisSource {
  readonly reader: Tree;
  readonly folder: string;
  readonly provider: SourceProvider;
}
```

`folder` is the requested directory relative to the tree root. Workflows read
`astra.yaml` at that root, including when invoked from a sub-analysis. Paths use POSIX separators.
A `Tree` represents a working tree or commit
snapshot and supplies binary reads, exact entry kinds, tracked paths, the
repository and commit it reads, and stand-in content through `follow`. It distinguishes
files, folders, symlinks and Git links. Regular source reads never follow symlinks.

`SourceProvider` supplies declaration resolution, historical trees, remote commits
and offline behavior. `Repository` supplies HEAD/commit queries, ancestry,
default remote, an optional shallow-clone edge, and tracked paths. `FollowedFile`
supports content reads and an optional streaming digest; `Tree` can also supply streaming digests.

Browser and Jupyter hosts can implement these interfaces using their repository
service. A filesystem-only Contents API cannot provide commit, tracking and
submodule facts by itself. The engine applies ASTRA semantics in TypeScript;
the provider supplies bytes and Git facts.

For Node, use the built-in provider:

```ts
import { NodeSourceProvider } from "@astra-spec/sdk/node";
import { resolve } from "@astra-spec/sdk/resolver";

const provider = new NodeSourceProvider({ offline: true });
const source = await provider.worktree("/path/to/analysis");
const analysis = await resolve(source);
```

The Node provider uses Git directly, reads commit objects without checking them
out, and fetches declared remote roots into the cache. Local declarations stay
inside one repository. A declaration with a commit must reach a repository root.
A clone made a few commits deep (`git clone --depth 1`, as CI checkouts and
hosted builds make) lacks earlier commits: the provider reads a commit it lacks,
and the history needed to check that it is an ancestor, from the clone's default
remote into the cache, unless offline. The clone itself is left unchanged.
The provider recognizes Git LFS and git-annex stand-ins at the declared file path.
It reads bounded prefixes to identify pointers and streams file content for hashing.

Source instances cache directory/object lookups for one operation. Open a fresh
source to observe structural file changes; a provider is not an atomic filesystem
snapshot.
