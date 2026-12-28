import { respond } from './api';

export default {
  fetch(request) {
    return respond(request);
  },
} satisfies ExportedHandler;
