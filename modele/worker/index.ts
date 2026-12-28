import { repondre } from './api';

export default {
  fetch(request) {
    return repondre(request);
  },
} satisfies ExportedHandler;
