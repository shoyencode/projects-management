import app from '../app.json';

export function App() {
  return (
    <main>
      <h1>{app.name}</h1>
      <p>{app.description}</p>
    </main>
  );
}
