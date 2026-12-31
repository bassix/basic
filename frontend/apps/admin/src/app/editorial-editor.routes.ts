import { editorRoutes } from '@basic/contexts/content/editorial-editor';
import { projectBlockProviders } from '@project/blocks';

export const { LIST_ROUTES, PAGE_ROUTES, CONTENT_ROUTES } = editorRoutes(projectBlockProviders);
