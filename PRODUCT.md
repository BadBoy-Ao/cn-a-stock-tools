# Product

## Register

product

## Platform

web

## Users

The primary user is one person managing personal investment data from a single China Merchants Securities account. The product is normally used on a private LAN and may occasionally be exposed through a protected Cloudflare Tunnel. Future AI contributors are a secondary audience: the codebase must make new tools and financial modules easy to add without weakening existing behavior.

## Product Purpose

Web Tools Everything combines focused personal tools in one authenticated application. Its first structured business module records account snapshots, holdings, cash movements, and trading activity, then separates cash flow from investment performance so the user can understand total assets, sector allocation, and security-level profit and loss. The existing image editor remains available as another module in the same product.

## Positioning

A private, inspectable personal operating system that turns sparse brokerage snapshots into trustworthy allocation and performance views without requiring a broker connection.

## Brand Personality

Calm, precise, and trustworthy. The interface should feel like a well-made analytical instrument: restrained enough for repeated use, clear about uncertainty, and direct about what the data can and cannot prove.

## Anti-references

Avoid marketing dashboards, oversized metric cards, neon trading terminals, decorative finance imagery, glass panels, nested cards, and interfaces that imply false precision. Do not treat deposits as profit, purchases as expenses, or estimated attribution as exact.

## Design Principles

1. Make accounting boundaries visible: cash movement, trading activity, and investment performance are separate views.
2. Put the hierarchy in the interface: account, asset type, custom sector, and individual security must remain easy to scan and drill into.
3. Prefer dense, familiar controls and tables over decorative containers.
4. State the actual comparison dates and data-quality level beside every calculated result.
5. Make extension mechanical: every tool registers routes, navigation, storage, and permissions through the same module contract.

## Accessibility & Inclusion

Target WCAG 2.1 AA contrast and keyboard access. Do not encode gains, losses, or data quality through color alone. Respect reduced motion, preserve readable table alternatives for charts, and keep all primary workflows usable on a narrow mobile viewport.
