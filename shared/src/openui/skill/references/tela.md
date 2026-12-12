# La tela: card, intestazione, primitivi

Card(children: (TextContent | MarkDownRenderer | CardHeader | Callout | CodeBlock | Image | ImageBlock | ImageGallery | Separator | HorizontalBarChart | RadarChart | PieChart | RadialChart | SingleStackedBarChart | ScatterChart | AreaChart | BarChart | LineChart | Table | TagBlock | Form | Buttons | IconButton | Steps | InlineHeader | EntityList | EditableTable | SnippetCardBlock | OverviewCardBlock | ContextCardBlock | CompositeCardBlock | VisualCardBlock | ListBlock | FollowUpBlock | SectionBlock | Tabs | Carousel)[], sources?: {url?: string, title: string, sourceName: string}[]) — Vertical container for all content in a chat response. Children stack top to bottom automatically. Optional sources ([{ title, sourceName, url }]) render as a Sources strip at the bottom and back inline [n] citations in TextContent.
CardHeader(title?: string, subtitle?: string) — Header with optional title and subtitle
InlineHeader(heading: string, description?: string) — Compact section heading with an optional one-line description, for use inside cards.
Separator(orientation?: "horizontal" | "vertical", decorative?: boolean) — Visual divider between content sections
Icon(name: string, category?: string) — A lucide icon by kebab-case name (e.g. 'circle-check'). Optional category picks a topical fallback when the name doesn't resolve.

- Pass sources on Card ([{ title, sourceName, url }]) when the answer relies on references, and cite them inline in TextContent as [1], [2] (1-based index into sources). A Sources strip renders at the bottom of the card.
- InlineHeader is a compact heading + description pair for labelling a block inside the response (lighter than CardHeader).
- Icon renders a lucide icon by kebab-case name; it is also used as the icon of IconButton, IconText and OptionCard.
