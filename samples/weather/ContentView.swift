import SwiftUI

struct ContentView: View {
    @State private var selectedCity = "San Francisco"
    @State private var useCelsius = false
    @State private var activeTab = "forecast"

    var body: some View {
        ZStack {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    Image(systemName: "location.fill")
                        .font(.subheadline)
                        .foregroundColor(.cyan)

                    Text(selectedCity)
                        .font(.headline)
                        .foregroundColor(.white)

                    Spacer()

                    if useCelsius {
                        Button(action: {
                            useCelsius = false
                        }) {
                            Text("°C")
                                .font(.subheadline)
                                .foregroundColor(.white)
                                .padding(8)
                                .background(Color.blue)
                                .cornerRadius(8)
                        }
                    } else {
                        Button(action: {
                            useCelsius = true
                        }) {
                            Text("°F")
                                .font(.subheadline)
                                .foregroundColor(.white)
                                .padding(8)
                                .background(Color.blue)
                                .cornerRadius(8)
                        }
                    }
                }
                .padding(16)
                .background(Color.black)

                HStack(spacing: 8) {
                    Button(action: {
                        selectedCity = "San Francisco"
                    }) {
                        Text("San Francisco")
                            .font(.caption)
                            .foregroundColor(.white)
                            .padding(8)
                            .background(Color.indigo)
                            .cornerRadius(12)
                    }

                    Button(action: {
                        selectedCity = "Tokyo"
                    }) {
                        Text("Tokyo")
                            .font(.caption)
                            .foregroundColor(.white)
                            .padding(8)
                            .background(Color.indigo)
                            .cornerRadius(12)
                    }

                    Button(action: {
                        selectedCity = "Reykjavik"
                    }) {
                        Text("Reykjavik")
                            .font(.caption)
                            .foregroundColor(.white)
                            .padding(8)
                            .background(Color.indigo)
                            .cornerRadius(12)
                    }

                    Spacer()
                }
                .padding(12)
                .background(Color.black)

                Divider()

                if activeTab == "cities" {
                    CitiesView(
                        selectedCity: $selectedCity,
                        useCelsius: $useCelsius,
                        activeTab: $activeTab
                    )
                } else {
                    ForecastView(
                        city: selectedCity,
                        useCelsius: useCelsius
                    )
                }

                Divider()

                HStack(spacing: 0) {
                    Spacer()

                    Button(action: {
                        activeTab = "forecast"
                    }) {
                        VStack(spacing: 4) {
                            Image(systemName: "sun.max.fill")
                                .font(.title3)
                                .foregroundColor(.cyan)
                            Text("Forecast")
                                .font(.caption)
                                .foregroundColor(.white)
                        }
                        .padding(10)
                    }

                    Spacer()

                    Button(action: {
                        activeTab = "cities"
                    }) {
                        VStack(spacing: 4) {
                            Image(systemName: "list.bullet")
                                .font(.title3)
                                .foregroundColor(.gray)
                            Text("Cities")
                                .font(.caption)
                                .foregroundColor(.white)
                        }
                        .padding(10)
                    }

                    Spacer()
                }
                .padding(8)
                .background(Color.black)
            }
        }
        .background(Color.black)
    }
}
