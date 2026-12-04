import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { changelogLoader } from '../changelog.mjs';

export const collections = {
	docs: defineCollection({
		loader: docsLoader(),
		schema: docsSchema({
			// The code a page describes, which `just check` reads to name the
			// pages a branch should look at (#800, describes.mjs).
			extend: z.object({ describes: z.array(z.string()).optional() }),
		}),
	}),
	changelog: defineCollection({ loader: changelogLoader() }),
};
