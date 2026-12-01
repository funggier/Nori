# Suitability and feasibility before modularization

Review cohesion, coupling, shared state, ownership, latency, security, deployment and change frequency. Classify **Recommended**, **Conditional**, **Not recommended**, **Confirmed infeasible**, or **Unknown**. For each unsuitable part, tell the user the exact component, evidence, consequence, better architecture and approval needed **before** changing requirements.

Good candidates own a cohesive replaceable feature and stable interfaces. Poor candidates include tiny helpers, core bootstrap invariants, inseparable critical sections and tightly coupled global transactions. Real-time callback loops often benefit from static/in-process contracts rather than an unloadable plug-in; native filters may still be independently configurable. Drivers/services require OS registration regardless of folder layout.

Do not equate costly or currently unverified with impossible; distinguish measured overhead from hypotheses and test when needed. Prefer the smallest useful boundary, preserving the requested feature set and quality.
