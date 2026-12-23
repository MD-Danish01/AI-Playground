import { tool } from "@openai/agents"
import { z } from "zod"

export const customWebSearch = tool({
    name: 'custom_web_search',
    description: 'Search the live web for up-to-date information, news, or facts.',
    parameters: z.object({
        query: z.string().describe('The search query to look up on the web.'),
    }),
    execute: async ({ query }) => {
        try {
            const response = await fetch('https://api.tavily.com/search', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    api_key: process.env.TAVILY_API_KEY,
                    query,
                    search_depth: 'basic', // Use 'advanced' for deeper context
                    max_results: 5,
                }),
            });

            if (!response.ok) {
                return `Search failed with status ${response.status}`;
            }

            const data = await response.json()
            const formattedResults = data.results.map(
                (r) =>
                    `Title: ${r.title}\nURL: ${r.url}\nSnippet: ${r.content}`
            );

            console.log("web search tool used")
            console.log(formattedResults.join('\n\n---\n\n'));
            return formattedResults.join('\n\n--\n\n')
        } catch (err) {
            console.log(err);

        }
    }
})
