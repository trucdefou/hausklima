#!/bin/sh
# Copies the messages of the plant sensors to home/plants/timed, with the time at which they arrive
mosquitto_sub -h mosquitto -t 'home/TheengsGateway/BTtoMQTT/+' -F '{"received":"%I","topic":"%t","data":%p}' |
  mosquitto_pub -h mosquitto -t home/plants/timed -l
