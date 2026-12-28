import projet from '../projet.json';

export function App() {
  return (
    <main>
      <h1>{projet.nom}</h1>
      <p>{projet.description}</p>
    </main>
  );
}
