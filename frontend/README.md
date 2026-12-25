# Dashboard

The web interface of Track Relay: React, TypeScript and Vite. It talks to the API directly from the browser.

| Command                                         | Purpose                                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `npm ci`                                        | Install                                                                          |
| `npm run dev`                                   | Development server on port 5182, with the API from `VITE_API_URL`                |
| `npm run dev:mock`                              | The same without an API. Requests are answered by a simulated one in the browser |
| `npm run lint`, `npm run typecheck`, `npm test` | Checks                                                                           |
| `npm run build`                                 | Production files in `dist`                                                       |
| `npm run api:types`                             | Generate the types again after a change of `docs/api/openapi.yaml`               |

In mock mode, `?mock=empty`, `?mock=viewer` and `?mock=own` show an empty workspace, the view of a viewer and a normal workspace instead of the demo.

`VITE_API_URL` is read when the files are built. The container takes it as a build argument:

```sh
docker build --build-arg VITE_API_URL=http://localhost:8082 -t track-relay-web .
docker run -p 5182:8080 track-relay-web
```

## Structure

| Folder                        | Contents                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `src/api`                     | Generated types, client, error handling, waiting for a sleeping server, queries |
| `src/auth`                    | Session with one shared token refresh                                           |
| `src/lib`                     | Rules without interface: timeline order, validation, formats, permissions       |
| `src/components`, `src/pages` | Interface                                                                       |
| `src/mocks`                   | Simulated API for tests and `dev:mock`. A test checks it against the contract   |
