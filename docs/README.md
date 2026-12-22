# TwoTab Documentation

These documents were rebuilt from a full read of the source at **v1.17.0**, then kept up to date through **v1.19.0** (the audit fixes, the grouping redesign, the UI/UX review fixes, the smaller build and the UI/UX analysis fixes). Each describes what the code does, not what it was meant to do. [known_issues.md](known_issues.md) lists what is still open and records every fix made by the audit.

| Document | Read it when you want to… |
|---|---|
| [architecture.md](architecture.md) | Understand the runtime contexts (service worker, popup, dashboard, dormant page, embedding worker), the messaging protocol, the storage engine, and the build output |
| [data_schema.md](data_schema.md) | Look up every storage key, type and default, and every import or export file format |
| [features.md](features.md) | Learn what each screen and button does from a user's point of view |
| [tools.md](tools.md) | Dig into Link Health, Duplicates, Domain Sorter and Stale Tabs (algorithms, thresholds, mutations) |
| [semantic_grouping.md](semantic_grouping.md) | Understand the on-device AI grouping pipeline: model, worker protocol, normalisation, clustering, naming, apply, cache, tests |
| [design_system.md](design_system.md) | Work on themes, tokens, the view-transition ripple, UI primitives or the Help Center |
| [privacy_and_network.md](privacy_and_network.md) | See exactly what network requests happen and which sensitive data is stored |
| [development.md](development.md) | Set up, build, test, run the real-world evaluation, understand CI, and cut a release |
| [ci_improvements.md](ci_improvements.md) | See the planned improvements to the CI pipeline and why each one matters |
| [known_issues.md](known_issues.md) | See open issues, the items that need verification in a browser, and the audit's remediation log |
| [uiux_analysis.md](uiux_analysis.md) | Read the v1.18.2 UI/UX analysis: every finding ranked by severity, with steps to reproduce, and the log of what was fixed in which commit |

## Keeping these docs accurate

- When a change alters behaviour, update the relevant document **and** `src/components/help/helpData.ts` in the same commit.
- Prefer naming functions and files over quoting line numbers; line numbers go stale quickly.
- When you fix something listed in `known_issues.md`, remove it there in the same change.
