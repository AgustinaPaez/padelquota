# Publicar en la web

1. Crear en GitHub un repositorio **público**, vacío, con rama `main`.
2. En Settings > Pages > Source elegir **GitHub Actions**.
3. Desde esta carpeta:

       git init -b main
       git add .
       git commit -m "app de ocupacion"
       git remote add origin https://github.com/TU_USUARIO/TU_REPO.git
       git push -u origin main

4. En la pestaña Actions mirar que la corrida quede en verde.
   La página queda en https://TU_USUARIO.github.io/TU_REPO/

## Cómo funciona
- Busca clubes en toda la zona oeste (una vez por día) y mide todos los que tengan canchas cubiertas.
- `clubes.json` son los que aparecen marcados al abrir. En la página se puede marcar cualquier otro.
- Corre cada hora aprox. (GitHub puede atrasarse). Guarda 8 semanas en la rama `datos`.
- Estimado: lo que no figura libre se cuenta como ocupado. Se mide hasta las 24:00.
- Si la corrida queda en rojo, abrirla y leer el error. Si ATC bloquea a GitHub, la página lo muestra.
- GitHub puede pausar las tareas programadas de repos sin actividad por 60 días: se reactivan desde Actions.
- Usa la API no documentada de ATC. Revisar sus términos antes de dejarlo corriendo.
