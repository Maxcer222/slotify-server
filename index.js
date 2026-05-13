const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*", methods: ["GET", "POST"] } });

// Вспомогательная функция: достаем записи ТОЛЬКО для конкретного юзера (комнаты)
async function getAppointmentsForRoom(roomName) {
  const all = await prisma.appointment.findMany();
  
  return all
    // Фильтруем базу, ищем только те записи, которые принадлежат этой ссылке
    .filter(app => app.clientName.startsWith(`${roomName}|||`))
    .map(app => {
      // Разбираем нашу строку: "ИмяКомнаты|||НазваниеПроцедуры|||ИмяКлиента"
      const parts = app.clientName.split('|||');
      const procedure = parts[1] || 'Запись';
      const client = parts[2] || '';
      
      return {
        id: app.id,
        title: `${procedure} (${client})`,
        start: app.startTime,
        end: app.endTime,
      };
    });
}

io.on('connection', (socket) => {
  // 1. Когда человек открывает свою ссылку, он подключается к "своей комнате"
  socket.on('join_room', async (roomName) => {
    socket.join(roomName); // Изолируем юзера
    socket.emit('load_appointments', await getAppointmentsForRoom(roomName));
  });

  // 2. Сохраняем запись с привязкой к комнате
  socket.on('add_appointment', async (data) => {
    try {
      let defaultService = await prisma.service.findFirst();
      if (!defaultService) {
        const dummyUser = await prisma.user.create({ data: { email: 'test@test.com', name: 'Система' } });
        defaultService = await prisma.service.create({ data: { name: 'Основная', userId: dummyUser.id } });
      }

      await prisma.appointment.create({
        data: {
          // Сохраняем владельца ссылки вместе с данными, чтобы не путалось
          clientName: `${data.room}|||${data.procedure}|||${data.clientName}`, 
          startTime: new Date(data.start),
          endTime: new Date(data.end),
          serviceId: defaultService.id
        }
      });
      
      // Отправляем новую карточку ТОЛЬКО тем, кто сидит по этой же ссылке
      io.to(data.room).emit('load_appointments', await getAppointmentsForRoom(data.room));
    } catch (error) {
      console.error(error);
    }
  });

  // 3. Удаление
  socket.on('delete_appointment', async (data) => {
    try {
      await prisma.appointment.delete({ where: { id: data.id } });
      io.to(data.room).emit('remove_appointment_from_ui', data.id);
    } catch (error) {}
  });
});

server.listen(3001, () => console.log(`Сервер запущен на порту 3001`));