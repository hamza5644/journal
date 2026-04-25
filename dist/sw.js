self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : { title: 'Journal', body: 'Time to write!' };
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/logo.png' // Ensure you have an icon or remove this line
    })
  );
});